// Una sola cuenta: el Resumen, el expediente, los reportes, la campanita y el portal muestran el MISMO dinero para los mismos casos.
// Las fechas son relativas a hoy (Panamá) porque «este mes», «vence» y «vencido» dependen del día. Datos inventados.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import postgres from 'postgres';
import { CREDENCIALES, SETUP_TOKEN, cliente, levantar } from './harness.mjs';
import { abrirPantalla, esperar } from './ui-harness.mjs';

let server, api, db, token; const id = {}; const tokens = {};
const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Panama' }).format(new Date());
const dia = n => { const d = new Date(`${hoy}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const dmy = iso => iso.split('-').reverse().join('-');
const ok = (r, estado = 200) => { assert.equal(r.estado, estado, JSON.stringify(r.datos)); return r.datos; };
const factura = async (payer, a, b, dueOn, lines, extra = {}) => ok(await api.post('/api/billing/invoices', { payerClientId: id[payer], kind: 'mensual', cycleStart: a, cycleEnd: b, issuedOn: a, dueOn, confirmDuplicate: true, ...extra,
  lines: lines.map(([n, unitAmount, lineType = 'plan']) => ({ beneficiaryClientId: id[n], unitAmount, lineType, description: lineType === 'plan' ? 'Mensualidad' : 'Clases fuera de ciclo' })) }), 201);
const cobro = async (payer, amount, paidOn, applications) => ok(await api.post('/api/billing/payments', { payerClientId: id[payer], amount, method: 'Yappy', paidOn, applications }), 201);
const plan = async (b, p, price, startsOn, extra = {}) => ok(await api.post(`/api/clients/${id[b]}/billing-subscriptions`, { beneficiaryClientId: id[b], payerClientId: id[p], kind: 'monthly', price, startsOn, ...extra }), 201);

before(async () => {
  server = await levantar(); api = cliente(server.base); db = postgres(server.databaseUrl, { onnotice: () => {}, max: 4 });
  token = ok(await api.post('/api/auth/setup', CREDENCIALES, { 'x-setup-token': SETUP_TOKEN }), 201).token; api.usarToken(token);
  for (const n of ['Papa', 'Hija', 'Atrasada', 'SinPlan', 'Pagada']) {
    id[n] = ok(await api.post('/api/clients', { fullName: n, cutoffDay: Number((n === 'Atrasada' ? dia(-10) : hoy).slice(8)), email: `${n.toLowerCase()}@prueba.test` }), 201).id;
    await db`UPDATE clients SET billing_model = 'monthly', standard_price = 999 WHERE id = ${id[n]}`;
  }
  await plan('Papa', 'Papa', 450, dia(-90)); await plan('Hija', 'Papa', 300, dia(-90)); await plan('Atrasada', 'Atrasada', 200, dia(-90)); await plan('Pagada', 'Pagada', 100, dia(-90));
  await db`INSERT INTO billing_subscriptions (owner_id, beneficiary_client_id, payer_client_id, kind, starts_on, ends_on, price, auto_generate)
    SELECT owner_id, id, id, 'monthly', ${dia(-60)}, ${dia(-5)}, 120, true FROM clients WHERE id = ${id.SinPlan}`;
  // Familia: emitida hoy, vence mañana, con $250 pagados. Trae además una clase fuera de ciclo de la hija ($50).
  const familia = await factura('Papa', hoy, dia(30), dia(1), [['Papa', 450], ['Hija', 300], ['Hija', 50, 'sesion']]);
  await cobro('Papa', 250, hoy, [{ invoiceId: familia.id, amount: 250 }]);
  // De hace 40 días y vencida: no está en el mes que mira el portal.
  await factura('Atrasada', dia(-40), dia(-10), dia(-39), [['Atrasada', 200]]);
  // De hace 40 días, pagada HOY: su dinero es de este mes. Y otra de $0, que no es un cobro pendiente.
  const vieja = await factura('Pagada', dia(-40), dia(-10), dia(-39), [['Pagada', 100]]);
  await cobro('Pagada', 100, hoy, [{ invoiceId: vieja.id, amount: 100 }]);
  await factura('Pagada', dia(-9), hoy, dia(-8), [['Pagada', 0]]);
  id.familia = familia.id;
  for (const n of ['Papa', 'Hija', 'Atrasada']) {
    const enlace = ok(await api.post(`/api/clients/${id[n]}/access-link`, {}), 201);
    tokens[n] = ok(await cliente(server.base).post(`/api/auth/access-link/${enlace.url.split('acceso=')[1]}`, { password: 'clave-del-portal-larga' })).token;
  }
}, { timeout: 90_000 });
after(async () => { await db?.end({ timeout: 1 }).catch(() => {}); await server?.parar(); });

const conPantalla = async (opciones, uso) => {
  const p = await abrirPantalla({ baseApi: server.base, ancho: 375, ...opciones });
  try { await uso(p); assert.deepEqual(p.errores, [], p.errores.join('\n')); } finally { await p.cerrar(); }
};
const texto = (p, selector) => p.q(selector)?.textContent.replace(/\s+/g, ' ').trim() ?? '';

test('Resumen: cobrado = pagos recibidos este mes; por cobrar = reporte de cuentas por cobrar', async () => {
  const cobrado = ok(await api.get('/api/billing/reports/collections')).months.find(m => m.month === hoy.slice(0, 7));
  const porCobrar = ok(await api.get('/api/billing/reports/receivables'));
  assert.deepEqual([cobrado.total, cobrado.count, porCobrar.total, porCobrar.rows.length], [350, 2, 750, 2]);
  await conPantalla({ token }, async p => {
    await esperar(() => texto(p, '#month-collected') === '$350.00', { mensaje: 'cobrado del mes' });
    assert.equal(texto(p, '#collection-trend'), '2 pagos recibidos');
    assert.equal(texto(p, '#pending-amount'), '$750.00');
    assert.equal(texto(p, '#pending-count'), '2 facturas pendientes');
    assert.match(texto(p, '#alerts'), /2 facturas por cobrar · \$750\.00.*1 vencida · \$200\.00/);
  });
});

test('avisos: quien está activo y sin plan vigente sale en el Resumen y en la campanita, y el toque abre su expediente', async () => {
  const avisos = ok(await api.get('/api/notifications')).filter(n => n.type === 'billing_gap');
  assert.ok(avisos.some(n => n.title === 'Sin plan de facturación: SinPlan' && n.clientId === id.SinPlan));
  assert.ok(avisos.some(n => n.title === 'Factura por crear a mano: Atrasada'));
  assert.ok(!avisos.some(n => /Papa|Hija/.test(n.title)));
  await conPantalla({ token }, async p => {
    await esperar(() => p.q(`[data-hueco-cliente="${id.SinPlan}"]`), { mensaje: 'aviso en el Resumen' });
    p.clic(p.q(`[data-hueco-cliente="${id.SinPlan}"]`));
    await esperar(() => /SinPlan/.test(texto(p, '#modal-content')), { mensaje: 'expediente abierto' });
  });
});

test('quien pasa de mensualidad a paquete se sigue facturando: no sale como faltante', async () => {
  await db`UPDATE billing_subscriptions SET ends_on = ${dia(-2)} WHERE beneficiary_client_id = ${id.Pagada}`;
  await plan('Pagada', 'Pagada', 280, dia(-1), { kind: 'package', cycleDays: 35 });
  const titulos = ok(await api.get('/api/notifications')).filter(n => n.type === 'billing_gap').map(n => n.title);
  assert.ok(!titulos.includes('Falta en la próxima factura: Pagada') && !titulos.includes('Sin plan de facturación: Pagada'), titulos.join('\n'));
});

test('las partes de una familia suman exactamente el saldo de su factura, sin centavos de más', async () => {
  const deuda = Object.fromEntries(ok(await api.get('/api/clients')).map(c => [c.full_name, Math.round(Number(c.deuda_pendiente) * 100)]));
  assert.deepEqual([deuda.Papa, deuda.Hija, deuda.Papa + deuda.Hija, deuda.Atrasada, deuda.Pagada], [30937, 24063, 55000, 20000, 0]);
});

test('los recordatorios de pago escriben la fecha dd-mm-aaaa', async () => {
  const pagos = ok(await api.get('/api/notifications')).filter(n => ['payment', 'overdue'].includes(n.type));
  assert.equal(pagos.length, 2);
  assert.ok(pagos.every(n => !/\d{4}-\d{2}-\d{2}/.test(n.body)), pagos.map(n => n.body).join('\n'));
});

test('expediente: pendiente hasta su vencimiento, vencido después; la familia cuadra con su factura', async () => {
  await conPantalla({ token }, async p => {
    await esperar(() => p.evaluar('data.clients?.length === 5 && data.invoices?.length === 4'), { mensaje: 'datos' });
    const ficha = n => { p.evaluar(`{ const caja = document.createElement('div'); caja.id = 'caja'; caja.innerHTML = clientBillingSection(data.clients.find(c => c.name === '${n}')); document.getElementById('caja')?.remove(); document.body.append(caja); }`); return texto(p, '#caja'); };
    const papa = ficha('Papa');
    assert.match(papa, new RegExp(`Pendiente · vence ${dmy(dia(1))}`)); assert.doesNotMatch(papa, /Morosidad|Vencido/);
    assert.match(papa, /Saldo pendiente\$550\.00.*Por sus propias clases: \$309\.37/);
    assert.match(papa, /\$800\.00 · saldo \$550\.00/);
    const hija = ficha('Hija');
    assert.match(hija, /Saldo pendiente\$240\.63.*a nombre de Papa/, 'incluye su clase fuera de ciclo');
    assert.match(hija, /Pagador: Papa/); assert.doesNotMatch(hija, /No hay cobros/);
    assert.match(ficha('Atrasada'), new RegExp(`Vencido desde el ${dmy(dia(-39))}.*\\$200\\.00`));
    assert.match(ficha('Pagada'), /Al día/);
  });
});

test('registrar un cobro actualiza el Resumen sin recargar', async () => {
  await conPantalla({ token, hash: '#billing' }, async p => {
    await esperar(() => p.q('[data-new-invoice-pay]') && texto(p, '#month-collected') === '$350.00', { mensaje: 'facturas' });
    p.clic(p.qa('[data-new-invoice-pay]').find(b => /Atrasada/.test(b.closest('tr').textContent)));
    await esperar(() => p.q('#new-payment-form input[data-invoice], #new-payment-allocator input'), { mensaje: 'reparto del cobro' });
    p.q('#new-payment-form').dispatchEvent(new p.window.Event('submit', { bubbles: true, cancelable: true }));
    await esperar(() => texto(p, '#month-collected') === '$550.00' && texto(p, '#pending-amount') === '$550.00', { mensaje: 'Resumen al día' });
  });
  await db`UPDATE billing_payment_applications SET reversed_at = now(), reversal_reason = 'prueba' WHERE amount = 200`;
  await db`UPDATE billing_payments SET voided_at = now(), void_reason = 'prueba' WHERE amount = 200`;
  await db`UPDATE billing_invoices SET status = 'pendiente' WHERE payer_client_id = ${id.Atrasada}`;
});

test('portal: la deuda no depende del período y coincide en Progreso y en Pagos; el plan muestra el precio que se factura', async () => {
  await conPantalla({ token: tokens.Atrasada }, async p => {
    await esperar(() => p.q('.portal-debt-card'), { mensaje: 'portal' });
    assert.match(texto(p, '.portal-debt-card'), /\$200\.00.*1 factura por pagar/);
    assert.match(texto(p, '#portal-pending-payment'), /1 factura pendiente por \$200\.00/);
    assert.match(texto(p, '#portal-plan'), /\$200\.00 · corte día/, 'el precio del plan, no los $999 de la ficha');
  });
});

test('portal de quien no paga su plan: ningún monto, ni en pantalla ni en la respuesta', async () => {
  const hija = cliente(server.base); hija.usarToken(tokens.Hija);
  const r = ok(await hija.get('/api/portal/summary'));
  assert.deepEqual([r.client.standard_price, r.client.credit_session_price, r.client.covered_by_other, r.invoices.length], [null, null, true, 0]);
  await conPantalla({ token: tokens.Hija }, async p => {
    await esperar(() => p.q('.portal-debt-card'), { mensaje: 'portal' });
    assert.match(texto(p, '.portal-debt-card'), /Cubierto/);
    for (const s of ['#portal-plan', '#portal-metrics', '#portal-pending-payment', '#portal-invoices']) assert.doesNotMatch(texto(p, s), /\$|Papa/, s);
  });
});

test('corregir el reparto conserva la clase fuera de ciclo y el cobro aplicado', async () => {
  const mal = await api.post(`/api/billing/invoices/${id.familia}/redistribute`, { reason: 'prueba', lines: [{ beneficiaryClientId: id.Papa, amount: 500 }, { beneficiaryClientId: id.Hija, amount: 300 }] });
  assert.equal(mal.estado, 400); assert.match(mal.datos.error, /\$750/);
  const r = ok(await api.post(`/api/billing/invoices/${id.familia}/redistribute`, { reason: 'prueba', lines: [{ beneficiaryClientId: id.Papa, amount: 500 }, { beneficiaryClientId: id.Hija, amount: 250 }] }), 201);
  assert.equal(r.total, 800);
  const lineas = await db`SELECT line_type, amount::float AS amount FROM billing_invoice_lines WHERE invoice_id = ${r.newId} ORDER BY amount`;
  assert.deepEqual(lineas.map(l => [l.line_type, l.amount]), [['sesion', 50], ['plan', 250], ['plan', 500]]);
  assert.deepEqual((await db`SELECT total::float AS total, status FROM billing_invoices WHERE id = ${r.newId}`).map(f => [f.total, f.status]), [[800, 'parcial']]);
});

test('plan terminado de alguien que sigue: propuesta con su corte, factura a mano y la siguiente sale sola', async () => {
  const corte = dia(-1), [{ anterior, fin }] = await db`SELECT (${corte}::date - interval '1 month')::date::text AS anterior, (${corte}::date + interval '1 month')::date::text AS fin`;
  await db`UPDATE clients SET billing_cutoff_day = ${Number(corte.slice(8))}, standard_price = 120 WHERE id = ${id.SinPlan}`;
  const previa = await factura('SinPlan', anterior, corte, anterior, [['SinPlan', 120]]);
  await cobro('SinPlan', 120, anterior, [{ invoiceId: previa.id, amount: 120 }]);
  const avisos = async () => ok(await api.get('/api/notifications')).filter(n => n.type === 'billing_gap' && /SinPlan/.test(n.title)).map(n => n.title);
  assert.deepEqual(await avisos(), ['Sin plan de facturación: SinPlan']);
  const [propuesta] = ok(await api.get(`/api/clients/${id.SinPlan}/billing-subscriptions`)).proposal;
  assert.deepEqual([propuesta.startsOn, propuesta.price, propuesta.kind, propuesta.autoGenerate], [corte, 120, 'monthly', true]);
  await plan('SinPlan', 'SinPlan', propuesta.price, propuesta.startsOn);
  const pendientes = await avisos();
  assert.equal(pendientes.length, 1, 'mientras no exista la factura de este ciclo, sigue avisando'); assert.doesNotMatch(pendientes[0], /Sin plan/);
  await factura('SinPlan', corte, fin, hoy, [['SinPlan', 120]]);
  assert.deepEqual(await avisos(), []);
  const proximas = ok(await api.get('/api/billing/generation/plan?horizon=35'));
  const siguiente = proximas.plan.filter(i => i.payerName === 'SinPlan');
  assert.deepEqual([siguiente[0]?.status, siguiente[0]?.cycleStart, Number(siguiente[0]?.total)], ['programada', fin, 120], JSON.stringify(siguiente));
});
