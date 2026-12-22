// Rutas de composición corporal: importar el CSV de InBody H40, recuperar
// mediciones de la papelera e informes en PDF. Lo del expediente va con
// requireStaff y filtrado por dueño; lo del portal, por la cuenta del cliente.
import type { FastifyInstance, FastifyReply, preHandlerHookHandler } from 'fastify';
import { z } from 'zod';
import type { JSONValue, Sql, TransactionSql } from 'postgres';
import { sql } from '../db.js';
import { sendPdf } from '../pdf-response.js';
import { fechaDmy } from '../panama-date.js';
import { bodyCompositionPdf, type ReportSnapshot } from './report-pdf.js';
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

const reportBody = z.object({
  assessmentId: z.string().uuid(),
  observations: z.string().trim().max(1500).default(''),
  goals: z.string().trim().max(1500).default(''),
  nextEvaluation: z.union([z.string().date(), z.literal('')]).nullish().transform(value => value || null),
  shared: z.boolean().default(false)
});
// Un informe cuya medición está en la papelera no se ve; vuelve si se restaura.
const unitBody = z.object({ unit: z.enum(['kg', 'lb']) });
const reportColumns = sql`r.id, r.assessment_id, r.observations, r.goals, r.next_evaluation::text AS next_evaluation, r.shared_at, r.updated_at, a.tested_at, a.device_model`;

export const sharedBodyReports = (clientId: string) => sql`
  SELECT r.id, a.tested_at FROM body_measurement_reports r JOIN inbody_assessments a ON a.id = r.assessment_id
  WHERE r.client_id = ${clientId} AND r.shared_at IS NOT NULL AND a.deleted_at IS NULL ORDER BY a.tested_at DESC`;

// Lo que dibuja el informe: la persona y sus mediciones, hasta la indicada o todas.
async function snapshotOf(db: Sql | TransactionSql, client: Record<string, any>, until: Date | null): Promise<ReportSnapshot> {
  const readings = await db`
    SELECT tested_at, device_model, values FROM inbody_assessments
    WHERE client_id = ${client.id} AND deleted_at IS NULL AND extraction_status = 'ready' AND (${until}::timestamptz IS NULL OR tested_at <= ${until}) ORDER BY tested_at`;
  return {
    client: client.full_name, trainer: client.trainer, sex: client.sex, heightCm: client.height_cm, birthDate: client.birth_date,
    readings: readings.map(row => ({ testedAt: (row.tested_at as Date).toISOString(), device: row.device_model || '', values: row.values }))
  };
}
const personColumns = sql`c.id, c.full_name, c.sex, c.height_cm::float AS height_cm, c.birth_date::text AS birth_date, u.full_name AS trainer`;

async function sendReport(reply: FastifyReply, row: Record<string, any> | undefined) {
  if (!row) return reply.code(404).send({ error: 'Informe no encontrado' });
  const snapshot = row.snapshot as ReportSnapshot;
  const name = snapshot.client.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const pdf = await bodyCompositionPdf(snapshot, { observations: row.observations, goals: row.goals, nextEvaluation: row.next_evaluation }, row.updated_at, row.weight_unit);
  return sendPdf(reply, pdf, `composicion-corporal-${name}-${fechaDmy(row.tested_at)}.pdf`);
}

export async function registerBodyCompositionRoutes(app: FastifyInstance, requireStaff: preHandlerHookHandler, requireAuth: preHandlerHookHandler) {
  app.get('/api/clients/:clientId/body-composition/reports', { preHandler: requireStaff }, async (request, reply) => {
    const auth = request.user as AuthUser;
    const clientId = z.string().uuid().parse((request.params as { clientId: string }).clientId);
    if (!(await clienteDelDueño(clientId, auth.sub))) return reply.code(404).send({ error: 'Cliente no encontrado' });
    return { reports: await sql`
      SELECT ${reportColumns} FROM body_measurement_reports r JOIN inbody_assessments a ON a.id = r.assessment_id
      WHERE r.client_id = ${clientId} AND a.deleted_at IS NULL ORDER BY a.tested_at DESC` };
  });

  // Kilogramos o libras: lo elige Eileen en el análisis o el propio cliente en su portal, y vale para ambos y para el PDF.
  app.put('/api/clients/:clientId/weight-unit', { preHandler: requireStaff }, async (request, reply) => {
    const auth = request.user as AuthUser; const clientId = z.string().uuid().parse((request.params as { clientId: string }).clientId);
    const { unit } = unitBody.parse(request.body);
    const [saved] = await sql`UPDATE clients SET weight_unit = ${unit}, updated_at = now() WHERE id = ${clientId} AND owner_id = ${auth.sub} RETURNING weight_unit`;
    return saved ?? reply.code(404).send({ error: 'Cliente no encontrado' });
  });
  app.put('/api/portal/weight-unit', { preHandler: requireAuth }, async (request, reply) => {
    const auth = request.user as AuthUser; if (auth.role !== 'client') return reply.code(403).send({ error: 'Acceso exclusivo para clientes' });
    const { unit } = unitBody.parse(request.body);
    const [saved] = await sql`UPDATE clients SET weight_unit = ${unit}, updated_at = now() WHERE portal_user_id = ${auth.sub} RETURNING weight_unit`;
    return saved ?? reply.code(404).send({ error: 'Portal de cliente no encontrado' });
  });

  // Crea el informe de una medición o actualiza el que ya tiene, con los valores
  // de ese momento.
  app.post('/api/clients/:clientId/body-composition/reports', { preHandler: requireStaff }, async (request, reply) => {
    const auth = request.user as AuthUser;
    const clientId = z.string().uuid().parse((request.params as { clientId: string }).clientId);
    const input = reportBody.parse(request.body);
    const saved = await sql.begin(async transaction => {
      const [client] = await transaction`
        SELECT ${personColumns} FROM clients c JOIN users u ON u.id = c.owner_id WHERE c.id = ${clientId} AND c.owner_id = ${auth.sub} FOR UPDATE OF c`;
      if (!client) return null;
      const [current] = await transaction`SELECT tested_at FROM inbody_assessments WHERE id = ${input.assessmentId} AND client_id = ${clientId} AND deleted_at IS NULL AND extraction_status = 'ready'`;
      if (!current) return null;
      const snapshot = await snapshotOf(transaction, client, current.tested_at);
      const [report] = await transaction`
        INSERT INTO body_measurement_reports (client_id, assessment_id, snapshot, observations, goals, next_evaluation, shared_at, created_by)
        VALUES (${clientId}, ${input.assessmentId}, ${transaction.json(snapshot as unknown as JSONValue)}, ${input.observations}, ${input.goals}, ${input.nextEvaluation}, ${input.shared ? transaction`now()` : null}, ${auth.sub})
        ON CONFLICT (assessment_id) DO UPDATE SET snapshot = EXCLUDED.snapshot, observations = EXCLUDED.observations, goals = EXCLUDED.goals,
          next_evaluation = EXCLUDED.next_evaluation, updated_at = now(),
          shared_at = CASE WHEN EXCLUDED.shared_at IS NULL THEN NULL ELSE COALESCE(body_measurement_reports.shared_at, EXCLUDED.shared_at) END
        RETURNING id, shared_at`;
      await transaction`
        INSERT INTO audit_log (user_id, user_email, action, route, target_id, detail, ip)
        VALUES (${auth.sub}, ${auth.email || null}, 'POST', ${request.routeOptions.url || ''}, ${report.id}, ${transaction.json({ clientId, assessmentId: input.assessmentId, shared: input.shared })}, ${request.ip || null})`;
      return report;
    });
    if (!saved) return reply.code(404).send({ error: 'Medición no encontrada' });
    return reply.code(201).send({ id: saved.id, shared_at: saved.shared_at });
  });

  app.delete('/api/body-composition/reports/:id', { preHandler: requireStaff }, async (request, reply) => {
    const auth = request.user as AuthUser; const id = z.string().uuid().parse((request.params as { id: string }).id);
    const [row] = await sql`DELETE FROM body_measurement_reports r USING clients c WHERE r.id = ${id} AND c.id = r.client_id AND c.owner_id = ${auth.sub} RETURNING r.client_id, r.assessment_id`;
    if (!row) return reply.code(404).send({ error: 'Informe no encontrado' });
    return { deleted: true, clientId: row.client_id, assessmentId: row.assessment_id };
  });

  app.get('/api/body-composition/reports/:id/pdf', { preHandler: requireStaff }, async (request, reply) => {
    const auth = request.user as AuthUser; const id = z.string().uuid().parse((request.params as { id: string }).id);
    const [row] = await sql`
      SELECT ${reportColumns}, r.snapshot, c.weight_unit FROM body_measurement_reports r JOIN inbody_assessments a ON a.id = r.assessment_id JOIN clients c ON c.id = r.client_id
      WHERE r.id = ${id} AND c.owner_id = ${auth.sub} AND a.deleted_at IS NULL`;
    return sendReport(reply, row);
  });

  // Su evolución al día, sin esperar a que se comparta nada: son los mismos datos
  // que ya ve en pantalla. Las notas sólo salen si el informe de esa medición se compartió.
  app.get('/api/portal/body-composition/pdf', { preHandler: requireAuth }, async (request, reply) => {
    const auth = request.user as AuthUser;
    if (auth.role !== 'client') return reply.code(403).send({ error: 'Acceso exclusivo para clientes' });
    const [client] = await sql`SELECT ${personColumns}, c.weight_unit FROM clients c JOIN users u ON u.id = c.owner_id WHERE c.portal_user_id = ${auth.sub} AND c.service_mode <> 'demo'`;
    const snapshot = client && await snapshotOf(sql, client, null); const latest = snapshot?.readings.at(-1);
    if (!latest) return sendReport(reply, undefined);
    const [notes] = await sql`
      SELECT r.observations, r.goals, r.next_evaluation::text AS next_evaluation FROM body_measurement_reports r JOIN inbody_assessments a ON a.id = r.assessment_id
      WHERE r.client_id = ${client.id} AND a.tested_at = ${latest.testedAt} AND a.deleted_at IS NULL AND r.shared_at IS NOT NULL`;
    return sendReport(reply, { observations: '', goals: '', next_evaluation: null, ...notes, snapshot, updated_at: new Date(), weight_unit: client.weight_unit, tested_at: new Date(latest.testedAt) });
  });

  app.get('/api/portal/body-composition/reports/:id/pdf', { preHandler: requireAuth }, async (request, reply) => {
    const auth = request.user as AuthUser; const id = z.string().uuid().parse((request.params as { id: string }).id);
    if (auth.role !== 'client') return reply.code(403).send({ error: 'Acceso exclusivo para clientes' });
    const [row] = await sql`
      SELECT ${reportColumns}, r.snapshot, c.weight_unit FROM body_measurement_reports r JOIN inbody_assessments a ON a.id = r.assessment_id JOIN clients c ON c.id = r.client_id
      WHERE r.id = ${id} AND c.portal_user_id = ${auth.sub} AND r.shared_at IS NOT NULL AND a.deleted_at IS NULL`;
    return sendReport(reply, row);
  });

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
