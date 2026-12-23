// Clases a crédito que se quedaron sin cobrar porque se marcaron cuando su ciclo ya había pasado.
//   * 'facturado': el ciclo tiene factura (o quedó en $0 entre dos facturas) y ahora hay más clases que las cobradas.
//     El generador ya no vuelve a ese ciclo: se cobran aparte o se dan por resueltas (credit_late_reviews).
//   * 'sin_factura': el último ciclo cerrado no tiene factura y sí clases (la fila "omitida" del plan). Frena las
//     facturas siguientes hasta que se crea a mano.
// Solo lee; no cambia ninguna factura.
import type { TransactionSql } from 'postgres';
import { billableSessions, planBillingGeneration } from './billing-generator.js';
import { redondearDinero } from './dinero.js';
import { fechaDeNegocioPanama, horaDeNegocioPanama, fechaDmy } from './panama-date.js';

type Tx = TransactionSql<Record<string, unknown>>;
export type LateCredit = {
  reason: 'facturado' | 'sin_factura'; payerId: string; payerName: string; beneficiaryId: string; beneficiaryName: string;
  cycleStart: string; cycleEnd: string; classes: number; unitAmount: number; amount: number; invoiceCode: string | null; billed: number;
};
const plural = (n: number) => `${n} ${n === 1 ? 'clase' : 'clases'}`;

export async function lateCreditClasses(tx: Tx, ownerId: string, today = fechaDeNegocioPanama(), hour = horaDeNegocioPanama()): Promise<LateCredit[]> {
  // Una fila por persona y pagador; si tuvo varios precios, el más reciente es el que se propone cobrar.
  const plans = await tx`
    SELECT DISTINCT ON (s.payer_client_id, s.beneficiary_client_id) s.payer_client_id::text AS payer_id, p.full_name AS payer_name,
      s.beneficiary_client_id::text AS beneficiary_id, b.full_name AS beneficiary_name, s.price::text AS price
    FROM billing_subscriptions s JOIN clients b ON b.id = s.beneficiary_client_id JOIN clients p ON p.id = s.payer_client_id
    WHERE s.owner_id = ${ownerId} AND s.kind = 'credit' AND s.auto_generate AND b.service_mode = 'standard' AND p.service_mode = 'standard'
    ORDER BY s.payer_client_id, s.beneficiary_client_id, s.starts_on DESC`;
  if (!plans.length) return [];
  const late: LateCredit[] = [];
  for (const plan of plans) {
    const payerId = plan.payer_id as string; const beneficiaryId = plan.beneficiary_id as string; const price = Number(plan.price);
    // Vigencias del plan: solo cuentan ciclos que alguna alcanzó (la misma regla del generador).
    const terms = await tx`SELECT starts_on::text AS starts, ends_on::text AS ends FROM billing_subscriptions
      WHERE owner_id = ${ownerId} AND kind = 'credit' AND auto_generate AND payer_client_id = ${payerId} AND beneficiary_client_id = ${beneficiaryId}`;
    const inForce = (start: string, end: string) => terms.some(term => (term.starts as string) <= end && (!term.ends || (term.ends as string) >= start));
    const invoices = await tx`
      SELECT i.number, i.origin, i.cycle_start::text AS cycle_start, i.cycle_end::text AS cycle_end,
        COALESCE(sum(l.quantity), 0)::float AS quantity, COALESCE(sum(l.sessions_reference), 0)::int AS reference, COALESCE(sum(l.amount), 0)::float AS amount
      FROM billing_invoices i LEFT JOIN billing_invoice_lines l ON l.invoice_id = i.id AND l.beneficiary_client_id = ${beneficiaryId} AND l.line_type <> 'ajuste'
      WHERE i.owner_id = ${ownerId} AND i.payer_client_id = ${payerId} AND i.kind = 'credito' AND i.status <> 'anulada'
      GROUP BY i.id ORDER BY i.cycle_start, i.number`;
    const reviews = await tx`
      SELECT r.cycle_start::text AS cycle_start, sum(r.classes)::int AS classes
      FROM credit_late_reviews r LEFT JOIN billing_invoices i ON i.id = r.invoice_id
      WHERE r.owner_id = ${ownerId} AND r.payer_client_id = ${payerId} AND r.beneficiary_client_id = ${beneficiaryId} AND (r.invoice_id IS NULL OR i.status <> 'anulada')
      GROUP BY r.cycle_start`;
    const resolved = new Map(reviews.map(row => [row.cycle_start as string, Number(row.classes)]));
    const check = async (cycleStart: string, cycleEnd: string, billed: number, invoiceCode: string | null) => {
      if (!inForce(cycleStart, cycleEnd)) return;
      const classes = await billableSessions(tx, beneficiaryId, cycleStart, cycleEnd) - billed - (resolved.get(cycleStart) ?? 0);
      if (classes > 0) late.push({ reason: 'facturado', payerId, payerName: plan.payer_name as string, beneficiaryId, beneficiaryName: plan.beneficiary_name as string,
        cycleStart, cycleEnd, classes, unitAmount: price, amount: redondearDinero(classes * price), invoiceCode, billed });
    };
    let previousEnd: string | null = null;
    for (const invoice of invoices) {
      const start = invoice.cycle_start as string; const end = invoice.cycle_end as string;
      // Hueco entre dos facturas: ciclos que cerraron en $0 y el generador saltó.
      if (previousEnd && previousEnd < start) await check(previousEnd, start, 0, null);
      // La carga inicial trae el total del mes en una sola línea, ya conciliado a mano: no se compara.
      if (invoice.origin !== 'carga_inicial') {
        // A mano se suele poner cantidad 1 con el importe del mes: vale lo mayor entre cantidad, referencia e importe ÷ tarifa.
        const billed = invoice.origin === 'manual'
          ? Math.max(Number(invoice.quantity), Number(invoice.reference), price > 0 ? Math.round(Number(invoice.amount) / price) : 0) : Number(invoice.quantity);
        await check(start, end, billed, `FAC-${String(invoice.number).padStart(4, '0')}`);
      }
      if (!previousEnd || end > previousEnd) previousEnd = end;
    }
  }
  const payers = new Set(plans.map(plan => plan.payer_id as string));
  for (const item of await planBillingGeneration(tx, ownerId, today, 0, hour, 'credito')) {
    if (item.status !== 'omitida' || !payers.has(item.payerId)) continue;
    for (const line of item.lines) late.push({ reason: 'sin_factura', payerId: item.payerId, payerName: item.payerName, beneficiaryId: line.beneficiaryId, beneficiaryName: line.beneficiaryName,
      cycleStart: item.cycleStart, cycleEnd: item.cycleEnd, classes: line.quantity, unitAmount: line.unitAmount, amount: line.amount, invoiceCode: null, billed: 0 });
  }
  return late;
}

export function lateCreditText(item: LateCredit) {
  const ciclo = `${fechaDmy(item.cycleStart)} → ${fechaDmy(item.cycleEnd)}`; const importe = `$${item.amount.toFixed(2)}`;
  const title = `Sin cobrar: ${plural(item.classes)} de ${item.beneficiaryName}`;
  if (item.reason === 'sin_factura') return { title, body: `El ciclo a crédito ${ciclo} cerró sin factura (${importe}). Créala: hasta entonces no salen solas las siguientes.` };
  const cobrado = item.invoiceCode ? `${item.invoiceCode} ya cobró ${plural(item.billed)} de ese ciclo` : 'Ese ciclo cerró sin nada que cobrar';
  return { title, body: `Ciclo a crédito ${ciclo}. ${cobrado} y después se ${item.classes === 1 ? 'marcó' : 'marcaron'} ${item.classes} más (${importe}).` };
}
