// Rutas de composición corporal (Fase 1): importar el CSV de InBody H40 y
// recuperar mediciones de la papelera. Todo va con requireStaff y filtrado por
// dueño, igual que el resto del expediente.
import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import { z } from 'zod';
import type { TransactionSql } from 'postgres';
import { sql } from '../db.js';
import { planCsvImport, sha256Of, type ExistingMeasurement, type PlannedItem } from './import.js';

type AuthUser = { sub: string; role: string; email: string };
const MAX_CSV_CHARS = 1_000_000;
const BODY_LIMIT = 1_500_000;

const importBody = z.object({
  fileName: z.string().min(1).max(200),
  csv: z.string().min(1).max(MAX_CSV_CHARS)
});
const confirmBody = importBody.extend({ sha256: z.string().regex(/^[0-9a-f]{64}$/) });

// La papelera y la vista previa solo muestran lo que Eileen necesita decidir:
// nunca se guarda ni se devuelve el archivo original.
const detalleDeFila = (item: PlannedItem) => ({ fila: item.fila, estado: item.estado, testedAt: item.testedAt, motivo: item.motivo, diferencias: item.diferencias });

async function clienteDelDueño(clientId: string, ownerId: string) {
  const [client] = await sql`SELECT id FROM clients WHERE id = ${clientId} AND owner_id = ${ownerId}`;
  return client ?? null;
}

// Siempre dentro de una transacción (la vista previa usa una de solo lectura),
// para leer el mismo estado que luego se confirma.
async function medicionesVivas(clientId: string, transaction: TransactionSql): Promise<ExistingMeasurement[]> {
  const rows = await transaction`
    SELECT tested_at, values FROM inbody_assessments
    WHERE client_id = ${clientId} AND deleted_at IS NULL`;
  return rows.map(row => ({ testedAt: row.tested_at as Date, values: row.values as Record<string, unknown> }));
}

export async function registerBodyCompositionRoutes(app: FastifyInstance, requireStaff: preHandlerHookHandler) {
  app.post('/api/clients/:clientId/body-composition/import/preview', { preHandler: requireStaff, bodyLimit: BODY_LIMIT }, async (request, reply) => {
    const auth = request.user as AuthUser;
    const clientId = z.string().uuid().parse((request.params as { clientId: string }).clientId);
    const input = importBody.parse(request.body);
    if (!(await clienteDelDueño(clientId, auth.sub))) return reply.code(404).send({ error: 'Cliente no encontrado' });
    const vivas = await sql.begin('isolation level repeatable read read only', transaction => medicionesVivas(clientId, transaction));
    const plan = planCsvImport(input.csv, vivas);
    if (!plan.ok) return reply.code(422).send({ error: plan.error, sha256: plan.sha256 });
    return {
      fileName: input.fileName, sha256: plan.sha256, deviceId: plan.deviceId, deviceLabel: plan.deviceLabel,
      deviceModel: plan.deviceModel, counts: plan.counts, items: plan.items
    };
  });

  app.post('/api/clients/:clientId/body-composition/import/confirm', { preHandler: requireStaff, bodyLimit: BODY_LIMIT }, async (request, reply) => {
    const auth = request.user as AuthUser;
    const clientId = z.string().uuid().parse((request.params as { clientId: string }).clientId);
    const input = confirmBody.parse(request.body);
    if (sha256Of(input.csv) !== input.sha256) {
      return reply.code(409).send({ error: 'El archivo no coincide con la vista previa. Vuelve a revisarlo antes de confirmar.' });
    }
    const resultado = await sql.begin(async transaction => {
      // Bloquear el expediente serializa las importaciones del mismo cliente:
      // dos confirmaciones a la vez no pueden ver el mismo estado previo.
      const [client] = await transaction`SELECT id FROM clients WHERE id = ${clientId} AND owner_id = ${auth.sub} FOR UPDATE`;
      if (!client) return { status: 404 as const };
      const plan = planCsvImport(input.csv, await medicionesVivas(clientId, transaction));
      if (!plan.ok) return { status: 422 as const, error: plan.error };
      const [registro] = await transaction`
        INSERT INTO body_measurement_imports (owner_id, client_id, user_id, device_id, file_name, file_sha256, counts, detail)
        VALUES (${auth.sub}, ${clientId}, ${auth.sub}, ${plan.deviceId}, ${input.fileName.slice(0, 200)}, ${plan.sha256},
          ${transaction.json(plan.counts)}, ${transaction.json(plan.items.map(detalleDeFila))})
        RETURNING id`;
      let guardadas = 0;
      for (const item of plan.items) {
        if (item.estado !== 'nueva' || !item.testedAt) continue;
        await transaction`
          INSERT INTO inbody_assessments (client_id, device_model, tested_at, values, confidence, extraction_status, review_notes, source, import_id)
          VALUES (${clientId}, ${plan.deviceModel}, ${item.testedAt}, ${transaction.json(item.values)}, '{}'::jsonb, 'ready', '[]'::jsonb, 'csv', ${registro.id})`;
        guardadas += 1;
      }
      return { status: 201 as const, importId: registro.id as string, guardadas, counts: plan.counts, items: plan.items.map(detalleDeFila) };
    });
    if (resultado.status === 404) return reply.code(404).send({ error: 'Cliente no encontrado' });
    if (resultado.status === 422) return reply.code(422).send({ error: resultado.error });
    return reply.code(201).send({ importId: resultado.importId, guardadas: resultado.guardadas, counts: resultado.counts, items: resultado.items });
  });

  app.get('/api/clients/:clientId/body-composition/trash', { preHandler: requireStaff }, async (request, reply) => {
    const auth = request.user as AuthUser;
    const clientId = z.string().uuid().parse((request.params as { clientId: string }).clientId);
    if (!(await clienteDelDueño(clientId, auth.sub))) return reply.code(404).send({ error: 'Cliente no encontrado' });
    const rows = await sql`
      SELECT id, tested_at, device_model, values, source, deleted_at, delete_reason FROM inbody_assessments
      WHERE client_id = ${clientId} AND deleted_at IS NOT NULL ORDER BY deleted_at DESC`;
    return { assessments: rows };
  });

  app.post('/api/inbody/:id/restore', { preHandler: requireStaff }, async (request, reply) => {
    const auth = request.user as AuthUser;
    const id = z.string().uuid().parse((request.params as { id: string }).id);
    try {
      const [restaurada] = await sql`
        UPDATE inbody_assessments a SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL
        FROM clients c
        WHERE a.id = ${id} AND c.id = a.client_id AND c.owner_id = ${auth.sub} AND a.deleted_at IS NOT NULL
        RETURNING a.id, a.tested_at`;
      if (!restaurada) return reply.code(404).send({ error: 'Medición no encontrada en la papelera' });
      return { restored: true, assessment: restaurada };
    } catch (error) {
      // Otra medición viva ocupa esa fecha: el índice parcial lo impide.
      if ((error as { code?: string }).code === '23505') {
        return reply.code(409).send({ error: 'Ya hay una medición vigente en esa fecha. Elimínala antes de restaurar esta.' });
      }
      throw error;
    }
  });
}
