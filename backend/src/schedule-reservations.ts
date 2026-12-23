// Reserva de horario (Joel, 22-12-2026): quien se ausenta ciclos completos paga un porcentaje de lo suyo (50 %) y conserva
// su horario. En una familia solo baja su parte. Si vuelve antes, las clases que tome en un ciclo reservado se cobran
// en la siguiente factura por lo que falta de su precio (la reserva ya pagó el resto). El cálculo de las facturas vive en billing-generator.ts.
import type { FastifyInstance, preHandlerAsyncHookHandler } from 'fastify';
import type { TransactionSql } from 'postgres';
import { z } from 'zod';
import { RESERVATION_PERCENT } from './contracts.js';
import { sql } from './db.js';
import { centavos, desdeCentavos } from './dinero.js';
import { addDays, planBillingGeneration } from './billing-generator.js';
import { fechaDeNegocioPanama, fechaDmy } from './panama-date.js';

type Tx = TransactionSql<Record<string, unknown>>;
type Cycle = { cycleStart: string; cycleEnd: string; amount: number; payerName: string };
const MAX_START_OPTIONS = 3; const MAX_CYCLES = 3;
const fail = (message: string, statusCode = 409): never => { throw Object.assign(new Error(message), { statusCode }); };

// La reserva en curso o por empezar de una persona.
export async function liveReservation(tx: Tx, clientId: string) {
  const [row] = await tx`
    SELECT id::text AS id, starts_on::text AS "startsOn", ends_on::text AS "endsOn", released_on::text AS "releasedOn", percent::float AS percent, reason
    FROM schedule_reservations WHERE client_id = ${clientId} AND cancelled_at IS NULL
      AND LEAST(ends_on, COALESCE(released_on - 1, ends_on)) >= (now() AT TIME ZONE 'America/Panama')::date
    ORDER BY starts_on LIMIT 1`;
  return row ?? null;
}
export async function assertNoReservation(tx: Tx, clientId: string) {
  const live = await liveReservation(tx, clientId);
  if (live) fail(`Tiene su horario reservado del ${fechaDmy(live.startsOn)} al ${fechaDmy(live.endsOn)}. Termina antes la reserva desde su expediente.`);
}

// Los próximos ciclos de la persona, tal como los facturaría el generador. Un ciclo ya facturado no se ofrece.
async function upcomingCycles(tx: Tx, ownerId: string, clientId: string): Promise<Cycle[]> {
  const mine = (await planBillingGeneration(tx, ownerId, fechaDeNegocioPanama(), 220))
    .filter(item => item.kind !== 'credito' && (item.status === 'emitir' || item.status === 'programada') && item.lines.some(line => line.beneficiaryId === clientId));
  if (!mine.length) return [];
  const main = mine.filter(item => item.payerId === mine[0].payerId && item.kind === mine[0].kind);
  return main.slice(0, MAX_START_OPTIONS + MAX_CYCLES - 1).map(item => ({
    cycleStart: item.cycleStart, cycleEnd: item.cycleEnd, payerName: item.payerName,
    // Lo suyo de ese ciclo, también si tiene una parte en la factura familiar y otra propia.
    amount: desdeCentavos(mine.filter(other => other.cycleStart === item.cycleStart).flatMap(other => other.lines)
      .filter(line => line.beneficiaryId === clientId && line.lineType !== 'sesion').reduce((sum, line) => sum + centavos(line.amount), 0))
  }));
}

export async function registerScheduleReservationRoutes(app: FastifyInstance, requireStaff: preHandlerAsyncHookHandler) {
  const audit = (tx: Tx, ownerId: string, action: string, id: string, detail: Record<string, unknown>) => tx`
    INSERT INTO billing_audit (owner_id, user_id, action, entity, entity_id, detail) VALUES (${ownerId}, ${ownerId}, ${action}, 'schedule_reservation', ${id}, ${tx.json(detail as never)})`;
  const lockClient = async (tx: Tx, ownerId: string, clientId: string) => {
    const [client] = await tx`SELECT id, full_name, status, service_mode FROM clients WHERE id = ${clientId} AND owner_id = ${ownerId} FOR UPDATE`;
    return client ?? fail('Cliente no encontrado', 404);
  };
  const clientParam = (request: { params: unknown }) => z.string().uuid().parse((request.params as { id: string }).id);

  app.get('/api/clients/:id/schedule-reservation', { preHandler: requireStaff }, async request => {
    const ownerId = (request.user as { sub: string }).sub; const clientId = clientParam(request);
    return sql.begin('isolation level repeatable read read only', async transaction => {
      const tx = transaction as unknown as Tx;
      const [client] = await tx`SELECT id FROM clients WHERE id = ${clientId} AND owner_id = ${ownerId}`;
      if (!client) fail('Cliente no encontrado', 404);
      const current = await liveReservation(tx, clientId);
      return { current, maxStartOptions: MAX_START_OPTIONS, maxCycles: MAX_CYCLES, cycles: current ? [] : await upcomingCycles(tx, ownerId, clientId) };
    });
  });

  app.post('/api/clients/:id/schedule-reservation', { preHandler: requireStaff }, async (request, reply) => {
    const ownerId = (request.user as { sub: string }).sub; const clientId = clientParam(request);
    const input = z.object({ startsOn: z.string().date(), cycles: z.number().int().min(1).max(MAX_CYCLES), percent: z.number().min(1).max(100).default(RESERVATION_PERCENT),
      reason: z.string().trim().max(300).optional() }).parse(request.body);
    const created = await sql.begin(async transaction => {
      const tx = transaction as unknown as Tx;
      const client = await lockClient(tx, ownerId, clientId);
      if (client!.status !== 'active' || client!.service_mode !== 'standard') fail('Solo se reserva el horario de un cliente activo.');
      await assertNoReservation(tx, clientId);
      const options = await upcomingCycles(tx, ownerId, clientId);
      const first = options.findIndex(cycle => cycle.cycleStart === input.startsOn);
      const chosen = first < 0 || first >= MAX_START_OPTIONS ? [] : options.slice(first, first + input.cycles);
      if (chosen.length !== input.cycles) fail('Ese ciclo ya se facturó o cambió. Vuelve a abrir la reserva.');
      const endsOn = chosen.at(-1)!.cycleEnd; const cuts = [input.startsOn, ...chosen.map(cycle => cycle.cycleEnd)];
      const [row] = await tx`
        INSERT INTO schedule_reservations (owner_id, client_id, starts_on, ends_on, cuts, percent, reason, created_by)
        VALUES (${ownerId}, ${clientId}, ${input.startsOn}, ${endsOn}, ${`{${cuts.join(',')}}`}::date[], ${input.percent}, ${input.reason || null}, ${ownerId}) RETURNING id::text AS id`;
      await tx`UPDATE sessions SET paused_hold = true, updated_at = now() WHERE client_id = ${clientId} AND status = 'scheduled'
        AND en_reserva_de_horario(client_id, (starts_at AT TIME ZONE 'America/Panama')::date)`;
      await audit(tx, ownerId, 'CREATE_SCHEDULE_RESERVATION', row.id as string, { clientName: client!.full_name, startsOn: input.startsOn, endsOn, percent: input.percent });
      return { id: row.id, startsOn: input.startsOn, endsOn, percent: input.percent };
    });
    return reply.code(201).send(created);
  });

  // Vuelve antes (o ya no se va). Un ciclo que no ha empezado vuelve a su precio normal; el que ya empezó o ya se facturó sigue
  // reservado, y las clases que tome desde ese día se cobran en la siguiente factura.
  app.post('/api/schedule-reservations/:id/release', { preHandler: requireStaff }, async request => {
    const ownerId = (request.user as { sub: string }).sub; const id = clientParam(request);
    const { returnsOn } = z.object({ returnsOn: z.string().date() }).parse(request.body);
    return sql.begin(async transaction => {
      const tx = transaction as unknown as Tx;
      const [found] = await tx`SELECT client_id FROM schedule_reservations WHERE id = ${id} AND owner_id = ${ownerId}`;
      if (!found) fail('Reserva no encontrada', 404);
      const client = await lockClient(tx, ownerId, found.client_id as string);
      const [row] = await tx`SELECT starts_on::text AS starts, ends_on::text AS ends, cuts::text[] AS cuts, cancelled_at FROM schedule_reservations WHERE id = ${id} FOR UPDATE`;
      if (row.cancelled_at) fail('Esa reserva ya se había quitado.');
      if (returnsOn > (row.ends as string)) fail(`La reserva termina sola el ${fechaDmy(row.ends)}: elige un día anterior.`, 400);
      const cuts = row.cuts as string[];
      const [issued] = await tx`
        SELECT max(i.cycle_start)::text AS last FROM billing_invoices i JOIN billing_invoice_lines l ON l.invoice_id = i.id
        WHERE i.owner_id = ${ownerId} AND i.status <> 'anulada' AND i.kind IN ('mensual', 'paquete') AND l.line_type = 'plan'
          AND l.beneficiary_client_id = ${found.client_id as string} AND i.cycle_start >= ${row.starts as string} AND i.cycle_start < ${row.ends as string}`;
      // Queda reservado hasta el corte que cierra el último ciclo empezado antes de volver, o el último ya facturado.
      const lastStart = [cuts.filter(cut => cut < returnsOn).at(-1), issued.last as string | null].filter(Boolean).sort().at(-1) as string | undefined;
      const endsOn = lastStart ? cuts.find(cut => cut > lastStart)! : null;
      if (endsOn) await tx`UPDATE schedule_reservations SET released_on = ${returnsOn}, ends_on = LEAST(ends_on, ${endsOn}::date) WHERE id = ${id}`;
      else await tx`UPDATE schedule_reservations SET released_on = ${returnsOn}, cancelled_at = now() WHERE id = ${id}`;
      await tx`UPDATE sessions SET paused_hold = false, updated_at = now() WHERE client_id = ${found.client_id as string} AND status = 'scheduled' AND paused_hold
        AND (starts_at AT TIME ZONE 'America/Panama')::date BETWEEN ${addDays(row.starts as string, 1)}::date AND ${row.ends as string}::date
        AND NOT en_reserva_de_horario(client_id, (starts_at AT TIME ZONE 'America/Panama')::date)`;
      await audit(tx, ownerId, 'RELEASE_SCHEDULE_RESERVATION', id, { clientName: client!.full_name, returnsOn, endsOn, cancelled: !endsOn });
      return { cancelled: !endsOn, endsOn };
    });
  });
}
