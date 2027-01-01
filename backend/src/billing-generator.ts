// Generador de facturas del módulo nuevo (etapa 1B-6).
//
// Emite las facturas recurrentes a partir de los PLANES DE FACTURACIÓN declarados en el expediente
// (billing_subscriptions), con las reglas decididas por Joel:
//   * Solo CONTINÚA: emite el ciclo siguiente al último facturado de cada pagador y modalidad (D-15).
//     Nunca emite un ciclo para quien no tiene factura previa ("sin referencia": se crea a mano y salta
//     una alerta) ni un ciclo atrasado (se avisa: "se crea a mano"): solo se emite EL MISMO DÍA que toca (RETRO_DAYS = 0, decisión de Joel 01-10-2026).
//   * Mensual y paquete son ANTICIPADOS: la factura sale el día en que empieza el ciclo y vence ese día (O-2).
//     El paquete usa su propia duración en días (Sara Djamous: 35).
//   * El CRÉDITO (Julio) es POSTPAGO: al cerrar el ciclo cobra las clases realmente impartidas (más las
//     cancelaciones que Eileen marcó como cobrables) × la tarifa por clase, en la ventana (corte anterior,
//     corte]. El día de corte pertenece al ciclo que termina y la factura sale ESE MISMO DÍA, a partir de
//     CREDIT_EMIT_HOUR (21:00 de Panamá), cuando las clases del día ya están marcadas.
//   * Una familia es UNA factura del pagador con una línea por persona; quien tiene un plan propio con
//     otro pagador (Ernesto) recibe además su propia factura.
//   * Las líneas con la casilla "Facturación automática" desmarcada se ignoran; las de personas en pausa o
//     inactivas tampoco se facturan.
//   * RESERVA DE HORARIO: un ciclo reservado cobra a esa persona su porcentaje (50 %) y guarda su horario. Si vuelve antes,
//     cada clase que tome en ese ciclo cobra SOLO LO QUE FALTA de su precio (la reserva ya pagó el resto) en la siguiente factura, sin
//     pasar nunca de su mensualidad completa. Las que se marquen tarde pasan a la factura que sigue.
//   * Sin retroactivos y sin duplicados: el índice único de ciclo por pagador y modalidad lo respalda.
//
// `planBillingGeneration` NO escribe (sirve para el modo sombra y para el reporte); `runBillingGeneration`
// escribe SOLO si el estado operativo lo permite (lo decide quien lo llama). "Hoy" se inyecta para poder
// probar con un reloj fijo.
import type { TransactionSql } from 'postgres';
import { sql } from './db.js';
import { centavos, desdeCentavos, redondearDinero } from './dinero.js';
import { fechaDeNegocioPanama, horaDeNegocioPanama, fechaDmy } from './panama-date.js';

// Solo el día que toca (Joel, 01-10-2026): sin facturas "de rezago". El bucle corre cada 15 minutos, así que hay ~96 intentos ese día; si aun así no salió, se avisa y se crea a mano.
export const RETRO_DAYS = 0;
// Las facturas automáticas nacen el día de corte y VENCEN AL DÍA SIGUIENTE (Joel, 01-10-2026): hasta entonces figuran como "pendiente de pago".
export const DUE_AFTER_DAYS = 1;
// A crédito (Julio): se emite EL DÍA DEL CORTE (último día del mes), pero solo a partir de esta hora de Panamá, para que ya estén marcadas las clases de ese día (Joel, 01-10-2026).
export const CREDIT_EMIT_HOUR = 21;

type Tx = TransactionSql<Record<string, unknown>>;
type Kind = 'mensual' | 'credito' | 'paquete';
const KIND_OF: Record<string, Kind> = { monthly: 'mensual', credit: 'credito', package: 'paquete' };
const billingCode = (number: unknown) => `FAC-${String(number).padStart(4, '0')}`;

// ── Fechas (puras) ───────────────────────────────────────────────────────────
const daysInMonth = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();
const pad = (value: number) => String(value).padStart(2, '0');
export function cutOn(year: number, month: number, cutDay: number) { return `${year}-${pad(month)}-${pad(Math.min(cutDay, daysInMonth(year, month)))}`; }
// Primer corte ESTRICTAMENTE posterior a la fecha (29, 30 y 31 se ajustan al último día del mes).
export function nextCutAfter(iso: string, cutDay: number): string {
  const [year, month] = iso.split('-').map(Number);
  const thisMonth = cutOn(year, month, cutDay);
  if (thisMonth > iso) return thisMonth;
  return month === 12 ? cutOn(year + 1, 1, cutDay) : cutOn(year, month + 1, cutDay);
}
export function addDays(iso: string, days: number): string {
  const base = new Date(`${iso}T12:00:00Z`);
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
}
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);

// ── Tipos ────────────────────────────────────────────────────────────────────
export type PlannedLine = {
  subscriptionId: string; beneficiaryId: string; beneficiaryName: string; description: string;
  quantity: number; unitAmount: number; amount: number; sessionsReference: number | null;
  // 'plan' es la línea del concepto; 'sesion' las clases fuera de ciclo (reactivación prorrateada).
  lineType?: 'plan' | 'sesion';
  // Línea de una reserva de horario: el ciclo al porcentaje ('plan') o las clases tomadas durante ella ('sesion').
  reservationId?: string;
};
export type PlannedInvoice = {
  payerId: string; payerName: string; kind: Kind; cycleStart: string; cycleEnd: string; cutDay: number;
  issuedOn: string; dueOn: string; lines: PlannedLine[]; total: number;
  // emitir: toca emitirla hoy; programada: llegará (solo en el horizonte); omitida: demasiado atrasada;
  // sin_cargo: crédito sin clases cobrables; sin_referencia: el pagador no tiene factura previa de esa modalidad
  status: 'emitir' | 'programada' | 'omitida' | 'sin_cargo' | 'sin_referencia';
  reason: string | null; referenceInvoiceId: string | null; referenceCode: string | null;
};
type Subscription = {
  id: string; beneficiaryId: string; beneficiaryName: string; beneficiaryStatus: string; payerId: string; payerName: string; payerStatus: string;
  payerCutDay: number; kind: Kind; cycleDays: number | null; sessionsReference: number | null; price: number; startsOn: string; endsOn: string | null;
};

async function loadSubscriptions(tx: Tx, ownerId: string): Promise<Subscription[]> {
  const rows = await tx`
    SELECT s.id::text AS id, s.beneficiary_client_id::text AS beneficiary_id, b.full_name AS beneficiary_name, b.status AS beneficiary_status,
      s.payer_client_id::text AS payer_id, p.full_name AS payer_name, p.status AS payer_status, p.billing_cutoff_day AS payer_cut_day,
      s.kind, s.cycle_days, s.sessions_reference, s.price::text AS price, s.starts_on::text AS starts_on, s.ends_on::text AS ends_on
    FROM billing_subscriptions s
    JOIN clients b ON b.id = s.beneficiary_client_id
    JOIN clients p ON p.id = s.payer_client_id
    WHERE s.owner_id = ${ownerId} AND s.auto_generate = true
      AND b.service_mode <> 'demo' AND p.service_mode <> 'demo'
    ORDER BY p.full_name, b.full_name, s.starts_on`;
  return rows.map(row => ({
    id: row.id as string, beneficiaryId: row.beneficiary_id as string, beneficiaryName: row.beneficiary_name as string, beneficiaryStatus: row.beneficiary_status as string,
    payerId: row.payer_id as string, payerName: row.payer_name as string, payerStatus: row.payer_status as string, payerCutDay: Number(row.payer_cut_day) || 1,
    kind: KIND_OF[row.kind as string], cycleDays: row.cycle_days == null ? null : Number(row.cycle_days),
    sessionsReference: row.sessions_reference == null ? null : Number(row.sessions_reference), price: Number(row.price),
    startsOn: row.starts_on as string, endsOn: (row.ends_on as string | null) ?? null
  }));
}

// Clases cobrables de una persona en la ventana (inicio, fin]: impartidas, más cancelaciones del cliente que
// Eileen marcó como cobrables (misma regla que el sistema anterior).
export async function billableSessions(tx: Tx, beneficiaryId: string, startExclusive: string, endInclusive: string) {
  const rows = await tx`
    SELECT count(*)::int AS n FROM sessions s
    WHERE s.client_id = ${beneficiaryId}
      AND (s.starts_at AT TIME ZONE 'America/Panama')::date > ${startExclusive}::date
      AND (s.starts_at AT TIME ZONE 'America/Panama')::date <= ${endInclusive}::date
      AND (s.status = 'completed'
        OR (s.status = 'cancelled' AND s.cancellation_kind = 'not_rescheduled'
          AND COALESCE(s.cancelled_by, 'client') = 'client' AND s.credit_charge = true))`;
  return Number(rows[0]?.n ?? 0);
}

// Pausas de cada persona (activas y reanudadas). La pausa NO mueve el corte: lo fija quien entrena en el expediente.
// Un ciclo que EMPIEZA durante una pausa no se factura; si la pausa ya se reanudó, las clases dadas desde la
// reactivación se cobran prorrateadas en la siguiente factura (líneas «fuera de ciclo»).
export type PausaRow = { starts: string; resumed: string | null };
export async function pausasDe(tx: Tx, clientIds: string[]) {
  const mapa = new Map<string, PausaRow[]>();
  for (const id of new Set(clientIds)) {
    const rows = await tx`
      SELECT starts_on::text AS starts, resumed_on::text AS resumed FROM client_package_pauses
      WHERE client_id = ${id} AND (status = 'active' OR (status = 'resumed' AND resumed_on IS NOT NULL))
      ORDER BY starts_on`;
    mapa.set(id, rows.map(row => ({ starts: row.starts as string, resumed: (row.resumed as string | null) ?? null })));
  }
  return mapa;
}
// La pausa que cubre ese día: empezó en o antes del día y todavía no se reanudó ese día.
export const pausaQueCubre = (pausas: Map<string, PausaRow[]>, id: string, dia: string) =>
  (pausas.get(id) ?? []).find(pausa => pausa.starts <= dia && (!pausa.resumed || dia < pausa.resumed));

// Reservas de horario de cada persona, con las clases que ya se les cobraron en facturas vigentes. `charged` crece también
// con lo que se planea, para que dos facturas del mismo plan (familiar y propia) no cobren la misma clase.
type Reserva = { id: string; starts: string; ends: string; cuts: string[]; percent: number; charged: number };
async function reservasDe(tx: Tx, ownerId: string) {
  const rows = await tx`
    SELECT r.id::text AS id, r.client_id::text AS client_id, r.starts_on::text AS starts, r.ends_on::text AS ends, r.cuts::text[] AS cuts, r.percent::float AS percent,
      COALESCE((SELECT sum(l.quantity) FROM billing_invoice_lines l JOIN billing_invoices i ON i.id = l.invoice_id
        WHERE l.reservation_id = r.id AND l.line_type = 'sesion' AND i.status <> 'anulada'), 0)::int AS charged
    FROM schedule_reservations r WHERE r.owner_id = ${ownerId} AND r.cancelled_at IS NULL ORDER BY r.starts_on`;
  const mapa = new Map<string, Reserva[]>();
  for (const row of rows) mapa.set(row.client_id as string, [...(mapa.get(row.client_id as string) ?? []), row as unknown as Reserva]);
  return mapa;
}
// Hasta cuándo se siguen buscando clases sin cobrar de una reserva terminada: dos facturas mensuales.
const RESERVA_LOOKBACK_DAYS = 62;

// Renovaciones anuladas, por pagador, modalidad, inicio de ciclo y beneficiario.
const claveRenovacion = (payerId: string, kind: Kind, cycleStart: string, beneficiaryId: string) => `${payerId}|${kind}|${cycleStart}|${beneficiaryId}`;
async function renovacionesAnuladas(tx: Tx, ownerId: string) {
  const rows = await tx`
    SELECT DISTINCT i.payer_client_id::text AS payer_id, i.kind, i.cycle_start::text AS cycle_start, l.beneficiary_client_id::text AS beneficiary_id
    FROM billing_invoices i JOIN billing_invoice_lines l ON l.invoice_id = i.id AND l.line_type = 'plan'
    WHERE i.owner_id = ${ownerId} AND i.status = 'anulada' AND i.kind IN ('mensual', 'paquete')`;
  return new Set(rows.map(row => claveRenovacion(row.payer_id as string, row.kind as Kind, row.cycle_start as string, row.beneficiary_id as string)));
}
// CAMBIO DE MODALIDAD: el plan termina dentro del ciclo y otro de distinta modalidad, con el mismo pagador, lo continúa sin dejar días libres.
// Si después volvió a la modalidad anterior no aplica: el aviso de este ciclo es lo único que recuerda que su factura nueva se crea a mano.
const continuaEnOtraModalidad = (line: Subscription, cycleEnd: string, todas: Subscription[]) => Boolean(line.endsOn && line.endsOn < cycleEnd
  && !todas.some(otra => otra.kind === line.kind && otra.payerId === line.payerId && otra.beneficiaryId === line.beneficiaryId && otra.startsOn > line.startsOn)
  && todas.some(otra => otra.kind !== line.kind && otra.payerId === line.payerId && otra.beneficiaryId === line.beneficiaryId
    && otra.startsOn > line.startsOn && otra.startsOn <= addDays(line.endsOn!, 1) && (!otra.endsOn || otra.endsOn > line.endsOn!)));

// ── Plan (sin escribir) ──────────────────────────────────────────────────────
export async function planBillingGeneration(tx: Tx, ownerId: string, today = fechaDeNegocioPanama(), horizonDays = 0, hour = horaDeNegocioPanama(), onlyKind?: Kind): Promise<PlannedInvoice[]> {
  const todas = await loadSubscriptions(tx, ownerId);
  const subscriptions = todas.filter(subscription => !onlyKind || subscription.kind === onlyKind);
  const groups = new Map<string, Subscription[]>();
  for (const subscription of subscriptions) {
    const key = `${subscription.payerId}|${subscription.kind}`;
    groups.set(key, [...(groups.get(key) ?? []), subscription]);
  }
  const horizon = addDays(today, horizonDays);
  const reservas = await reservasDe(tx, ownerId);
  const anuladas = await renovacionesAnuladas(tx, ownerId);
  const planned: PlannedInvoice[] = [];

  for (const lines of groups.values()) {
    const { payerId, payerName, kind, payerCutDay } = lines[0];
    const [last] = await tx`
      SELECT id::text AS id, number, cycle_start::text AS cycle_start, cycle_end::text AS cycle_end, cut_day FROM billing_invoices
      WHERE owner_id = ${ownerId} AND payer_client_id = ${payerId} AND kind = ${kind} AND status <> 'anulada'
      ORDER BY cycle_start DESC, number DESC LIMIT 1`;
    const base = { payerId, payerName, kind, cutDay: payerCutDay };
    if (!last) {
      // Solo se avisa si alguien de ese pagador facturaría hoy: cliente y pagador activos y el plan sin terminar.
      // Una persona inactiva, en pausa o con el plan cerrado no necesita su primera factura (Alan Cohen, 15-12-2026).
      if (!lines.some(line => line.beneficiaryStatus === 'active' && line.payerStatus === 'active' && (!line.endsOn || line.endsOn >= today))) continue;
      planned.push({ ...base, cycleStart: today, cycleEnd: today, issuedOn: today, dueOn: today, lines: [], total: 0, status: 'sin_referencia',
        reason: 'Sin factura previa de esta modalidad: la primera se crea a mano (D-15)', referenceInvoiceId: null, referenceCode: null });
      continue;
    }
    let refEnd = last.cycle_end as string;
    // La pausa no mueve el corte: lo fija quien entrena. Un ciclo que empieza en pausa se salta más abajo.
    if (kind !== 'paquete') {
      // CAMBIO DE DÍA DE CORTE: si el cycle_end de la última factura no cae en el día de corte actual, el siguiente ciclo arranca en el nuevo corte, sin micro-ciclo puente.
      const [ceY, ceM] = refEnd.split('-').map(Number);
      if (refEnd !== cutOn(ceY, ceM, payerCutDay)) refEnd = nextCutAfter(refEnd, payerCutDay);
    }
    // Clases fuera de ciclo pendientes de cobrar: personas que reanudaron dentro de un ciclo que se saltó.
    const pendientes: { line: Subscription; desde: string; cycleStart: string; cycleEnd: string }[] = [];
    const pausas = await pausasDe(tx, lines.map(line => line.beneficiaryId));
    let referenceInvoiceId = last.id as string; let referenceCode = billingCode(last.number);
    for (let guard = 0; guard < 24; guard += 1) {
      const cycleStart = refEnd;
      const porCobrar = pendientes.splice(0);
      const packageDays = kind === 'paquete' ? (lines.find(line => line.cycleDays)?.cycleDays ?? 35) : null;
      const cycleEnd = kind === 'paquete' ? addDays(cycleStart, packageDays!) : nextCutAfter(cycleStart, payerCutDay);
      // Una línea cuenta si estaba vigente en el ciclo (anticipadas: al empezar; crédito: durante la ventana).
      const inForce = lines.filter(line => line.startsOn <= (kind === 'credito' ? cycleEnd : cycleStart) && (!line.endsOn || line.endsOn >= cycleStart)
        // Si su renovación se anuló por un cambio de modalidad, ese ciclo no se vuelve a emitir ni se pide a mano (Sara, 01-01-2027).
        // Con clases fuera de ciclo por cobrar se mantiene: esta factura es la que las cobra o avisa de ellas.
        && !(kind !== 'credito' && !porCobrar.length && anuladas.has(claveRenovacion(payerId, kind, cycleStart, line.beneficiaryId)) && continuaEnOtraModalidad(line, cycleEnd, todas)));
      // Una persona en pausa cuando empezó el ciclo queda fuera de él. Si ya reanudó, sus clases desde la reactivación
      // se cobran en la siguiente factura (fuera de ciclo). A crédito no aplica: se factura lo ya dado.
      const enPausa = new Set(kind === 'credito' ? [] : inForce.filter(line => pausaQueCubre(pausas, line.beneficiaryId, cycleStart)).map(line => line.id));
      for (const line of inForce) {
        if (!enPausa.has(line.id)) continue;
        const pausa = pausaQueCubre(pausas, line.beneficiaryId, cycleStart)!;
        if (pausa.resumed && pausa.resumed <= cycleEnd) pendientes.push({ line, desde: pausa.resumed, cycleStart, cycleEnd });
      }
      const statusOk = inForce.filter(line => !enPausa.has(line.id) && line.beneficiaryStatus === 'active' && line.payerStatus === 'active');
      // A crédito se factura LO QUE YA SE DIO (clases cumplidas y cancelaciones cobradas) aunque el cliente esté ahora en pausa o inactivo; las anticipadas exigen cliente activo.
      const active = kind === 'credito' ? inForce : statusOk;
      if (!active.length && enPausa.size) {
        // Ciclo que empezó en pausa: se salta sin factura. Si alguna pausa sigue abierta, no se planea más hasta reanudarla.
        if (inForce.some(line => enPausa.has(line.id) && !pausaQueCubre(pausas, line.beneficiaryId, cycleStart)!.resumed)) break;
        pendientes.unshift(...porCobrar);
        refEnd = cycleEnd;
        continue;
      }
      if (!active.length) break;
      if (kind === 'credito' && !statusOk.length && cycleEnd > today) break;   // en pausa o inactivo: solo se factura lo ya dado, al cerrar el ciclo (sin filas "programadas" de relleno)
      // Cuándo toca emitirla: anticipadas al empezar el ciclo; crédito el día de corte (fin del ciclo), a partir de CREDIT_EMIT_HOUR.
      const due = kind === 'credito' ? cycleEnd : cycleStart;
      if (due > horizon) break;
      const issuedOn = kind === 'credito' ? cycleEnd : cycleStart;
      let status: PlannedInvoice['status'] = due <= today ? 'emitir' : 'programada';
      let reason: string | null = null;
      if (kind === 'credito' && due === today && hour < CREDIT_EMIT_HOUR) { status = 'programada'; reason = `Se emite hoy desde las ${CREDIT_EMIT_HOUR}:00, al cerrar el día de corte, con las clases ya marcadas`; }
      if (status === 'emitir' && daysBetween(due, today) > RETRO_DAYS) {
        status = 'omitida'; reason = `El ciclo ${kind === 'credito' ? 'cerró' : 'empezó'} hace ${daysBetween(due, today)} ${daysBetween(due, today) === 1 ? 'día' : 'días'}: las facturas automáticas solo se emiten el mismo día del corte; se crea a mano.`;
      }
      const invoiceLines: PlannedLine[] = [];
      let projection = false;
      for (const line of active) {
        if (kind === 'credito') {
          // Programada con el ciclo ya en curso: PROYECCIÓN con lo marcado hasta hoy (no se emite; el importe final se confirma el día de corte desde CREDIT_EMIT_HOUR).
          const enCurso = status === 'programada' && cycleStart <= today;
          const quantity = status === 'programada' && !enCurso ? 0 : await billableSessions(tx, line.beneficiaryId, cycleStart, cycleEnd);
          if (enCurso) projection = true;
          invoiceLines.push({ subscriptionId: line.id, beneficiaryId: line.beneficiaryId, beneficiaryName: line.beneficiaryName, description: 'Sesiones a crédito',
            quantity, unitAmount: line.price, amount: desdeCentavos(quantity * centavos(line.price)), sessionsReference: quantity || null });
        } else {
          const base = kind === 'paquete' ? 'Paquete' : 'Mensualidad';
          const desc = line.sessionsReference ? `${base} (${line.sessionsReference} clases)` : base;
          const reserva = (reservas.get(line.beneficiaryId) ?? []).find(item => item.starts <= cycleStart && cycleStart < item.ends);
          if (reserva) {
            const amount = redondearDinero(line.price * reserva.percent / 100);
            invoiceLines.push({ subscriptionId: line.id, beneficiaryId: line.beneficiaryId, beneficiaryName: line.beneficiaryName, reservationId: reserva.id,
              description: `Reserva de horario (${reserva.percent} %)`, quantity: 1, unitAmount: amount, amount, sessionsReference: null });
          } else invoiceLines.push({ subscriptionId: line.id, beneficiaryId: line.beneficiaryId, beneficiaryName: line.beneficiaryName,
            description: desc, quantity: 1, unitAmount: line.price, amount: line.price, sessionsReference: line.sessionsReference });
        }
      }
      // CLASES FUERA DE CICLO: desde la reactivación hasta el fin del ciclo saltado, a precio por clase del concepto
      // (precio ÷ clases del concepto). Se cobran en la primera factura que se emite después.
      if (status === 'emitir' || status === 'programada') {
        for (const pend of porCobrar) {
          const n = await billableSessions(tx, pend.line.beneficiaryId, addDays(pend.desde, -1), pend.cycleEnd);
          if (!n) continue;
          if (!pend.line.sessionsReference) {
            reason = reason ?? `${pend.line.beneficiaryName} tomó ${n} ${n === 1 ? 'clase' : 'clases'} fuera de ciclo, pero su concepto no tiene número de clases: se cobran a mano`;
            continue;
          }
          const unitPrice = redondearDinero(pend.line.price / pend.line.sessionsReference);
          invoiceLines.push({ subscriptionId: pend.line.id, beneficiaryId: pend.line.beneficiaryId, beneficiaryName: pend.line.beneficiaryName,
            description: `${n} ${n === 1 ? 'clase' : 'clases'} fuera de ciclo (reactivación) · ${fechaDmy(pend.desde)} → ${fechaDmy(pend.cycleEnd)}`,
            quantity: n, unitAmount: unitPrice, amount: redondearDinero(n * unitPrice), sessionsReference: null, lineType: 'sesion' });
        }
      } else if (status === 'omitida') {
        // La factura omitida se crea a mano y el bucle termina aquí: sin este aviso, las clases fuera de ciclo no se
        // cobrarían en ningún lado. El aviso dice cuáles agregar a mano (misma ventana que arriba: el día de corte es
        // del ciclo que vence ese día, que es el saltado).
        for (const pend of porCobrar) {
          const n = await billableSessions(tx, pend.line.beneficiaryId, addDays(pend.desde, -1), pend.cycleEnd);
          if (n) reason = `${reason ?? ''} Agrega a mano ${n} ${n === 1 ? 'clase' : 'clases'} fuera de ciclo de ${pend.line.beneficiaryName} (${fechaDmy(pend.desde)} → ${fechaDmy(pend.cycleEnd)}).`.trim();
        }
      }
      // CLASES DURANTE UNA RESERVA ya cerrada (hasta este corte): las tomadas menos las que ya se cobraron.
      if (kind !== 'credito') for (const line of active) for (const reserva of reservas.get(line.beneficiaryId) ?? []) {
        const hasta = reserva.ends < cycleStart ? reserva.ends : cycleStart;
        if (hasta <= reserva.starts || daysBetween(reserva.ends, cycleStart) > RESERVA_LOOKBACK_DAYS) continue;
        // Por ciclo, y como máximo las clases de su concepto: con la reserva suman su mensualidad completa, nunca más.
        let tomadas = 0;
        for (const [i, corte] of reserva.cuts.slice(1).entries()) if (corte <= hasta) tomadas += Math.min(await billableSessions(tx, line.beneficiaryId, reserva.cuts[i], corte), line.sessionsReference ?? Infinity);
        const n = tomadas - reserva.charged;
        if (n <= 0) continue;
        const clases = `${n} ${n === 1 ? 'clase' : 'clases'}`;
        if (!line.sessionsReference) { reason = `${reason ? `${reason} ` : ''}${line.beneficiaryName} tomó ${clases} durante su reserva, pero su concepto no tiene número de clases: se cobran a mano.`; continue; }
        // Una factura omitida se crea a mano: estas clases no se agregan ahí, porque la siguiente automática las cobra.
        if (status === 'omitida') { reason = `${reason ?? ''} No agregues ${n === 1 ? 'la' : 'las'} ${clases} que ${line.beneficiaryName} tomó durante su reserva: ${n === 1 ? 'se cobra sola' : 'se cobran solas'} en la factura siguiente.`.trim(); continue; }
        // Se reparte en centavos lo que falta de la mensualidad: el acumulado por clases nunca pasa de ella, aunque el precio por clase no sea exacto.
        const falta = centavos(line.price) - centavos(redondearDinero(line.price * reserva.percent / 100)); const porCiclo = line.sessionsReference;
        const acumulado = (clasesCobradas: number) => Math.floor(clasesCobradas / porCiclo) * falta + Math.round(falta * (clasesCobradas % porCiclo) / porCiclo);
        const amount = desdeCentavos(acumulado(tomadas) - acumulado(reserva.charged));
        if (!falta) continue;
        reserva.charged += n;
        invoiceLines.push({ subscriptionId: line.id, beneficiaryId: line.beneficiaryId, beneficiaryName: line.beneficiaryName, reservationId: reserva.id, lineType: 'sesion',
          description: `${clases} durante la reserva de horario, ${100 - reserva.percent} % restante · ${fechaDmy(reserva.starts)} → ${fechaDmy(hasta)}`, quantity: n, unitAmount: desdeCentavos(Math.round(falta / porCiclo)), amount, sessionsReference: null });
      }
      const total = desdeCentavos(invoiceLines.reduce((sum, line) => sum + centavos(line.amount), 0));
      if (projection && status === 'programada' && !reason) {
        const clases = invoiceLines.reduce((sum, line) => sum + line.quantity, 0);
        reason = `Proyección con lo marcado hasta hoy: ${clases} ${clases === 1 ? 'clase' : 'clases'}. El importe final se confirma el ${fechaDmy(cycleEnd)} desde las ${CREDIT_EMIT_HOUR}:00`;
      }
      // Un ciclo a crédito ya cerrado y sin clases no deja nada por cobrar: se sigue con el siguiente. Antes quedaba omitido en $0
      // para siempre y ningún ciclo posterior llegaba a facturarse.
      if (kind === 'credito' && status === 'omitida' && total === 0) { refEnd = cycleEnd; continue; }
      if (kind === 'credito' && status === 'emitir' && total === 0) { status = 'sin_cargo'; reason = 'Sin clases cobrables en el ciclo: no hay nada que facturar'; }
      planned.push({ ...base, cycleStart, cycleEnd, issuedOn, dueOn: addDays(issuedOn, DUE_AFTER_DAYS), lines: invoiceLines.filter(line => kind !== 'credito' || line.quantity > 0 || status === 'programada'), total,
        status, reason, referenceInvoiceId, referenceCode });
      // Para planear el ciclo siguiente se supone emitido este.
      refEnd = cycleEnd; referenceInvoiceId = '(plan)'; referenceCode = '(plan)';
      if (status === 'omitida') break;
    }
  }
  return planned.sort((a, b) => a.cycleStart.localeCompare(b.cycleStart) || a.payerName.localeCompare(b.payerName, 'es'));
}

// ── Emisión (escribe) ────────────────────────────────────────────────────────
export type GenerationResult = { created: { code: string; invoiceId: string; payerName: string; kind: Kind; cycleStart: string; cycleEnd: string; total: number }[];
  skipped: { payerName: string; kind: Kind; status: PlannedInvoice['status']; reason: string | null }[] };

// Emite lo que toca HOY. Cada factura va en su propia transacción: si una falla, las demás siguen.
export async function runBillingGeneration(ownerId: string, today = fechaDeNegocioPanama(), hour = horaDeNegocioPanama()): Promise<GenerationResult> {
  const plan = await sql.begin('isolation level repeatable read read only', tx => planBillingGeneration(tx as unknown as Tx, ownerId, today, 0, hour));
  const result: GenerationResult = { created: [], skipped: [] };
  for (const item of plan) {
    if (item.status !== 'emitir') { result.skipped.push({ payerName: item.payerName, kind: item.kind, status: item.status, reason: item.reason }); continue; }
    try {
      const created = await sql.begin(async tx => {
        // Vuelve a comprobar dentro de la transacción (otro proceso pudo emitirla): el índice único lo respalda.
        const [{ n }] = await tx`SELECT billing_next_number(${ownerId}) AS n`;
        const [invoice] = await tx`
          INSERT INTO billing_invoices (owner_id, number, payer_client_id, kind, origin, cycle_start, cycle_end, cut_day, issued_on, due_on, total, notes)
          VALUES (${ownerId}, ${n}, ${item.payerId}, ${item.kind}, 'auto', ${item.cycleStart}, ${item.cycleEnd}, ${item.cutDay}, ${item.issuedOn}, ${item.dueOn}, ${item.total},
            ${`Generada automáticamente (${today})`})
          RETURNING id::text AS id`;
        for (const line of item.lines) {
          await tx`
            INSERT INTO billing_invoice_lines (invoice_id, beneficiary_client_id, line_type, description, quantity, unit_amount, amount, sessions_reference, reservation_id)
            VALUES (${invoice.id}, ${line.beneficiaryId}, ${line.lineType ?? 'plan'}, ${line.description}, ${line.quantity}, ${line.unitAmount}, ${line.amount}, ${line.sessionsReference}, ${line.reservationId ?? null})`;
        }
        await tx`INSERT INTO billing_audit (owner_id, user_id, action, entity, entity_id, detail)
          VALUES (${ownerId}, NULL, 'GENERATE_INVOICE', 'invoice', ${invoice.id}, ${tx.json({ code: billingCode(n), kind: item.kind, cycleStart: item.cycleStart, cycleEnd: item.cycleEnd,
            total: item.total, reference: item.referenceCode } as any)})`;
        return { code: billingCode(n), invoiceId: invoice.id as string };
      });
      result.created.push({ ...created, payerName: item.payerName, kind: item.kind, cycleStart: item.cycleStart, cycleEnd: item.cycleEnd, total: item.total });
    } catch (error) {
      const pg = error as { code?: string; constraint_name?: string };
      if (pg.code === '23505' && pg.constraint_name === 'billing_invoices_cycle_idx') {
        result.skipped.push({ payerName: item.payerName, kind: item.kind, status: 'emitir', reason: 'Ya existía una factura de ese ciclo' });
      } else throw error;
    }
  }
  return result;
}
