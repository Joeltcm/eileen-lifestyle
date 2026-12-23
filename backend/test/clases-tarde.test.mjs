// Clases a crédito marcadas cuando su ciclo ya se facturó: el aviso, cómo se resuelve y qué NO debe avisar. Datos inventados.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import postgres from 'postgres';
import { CREDENCIALES, SETUP_TOKEN, cliente, levantar } from './harness.mjs';
import { abrirPantalla, esperar } from './ui-harness.mjs';

let servidor; let api; let db; let token; let dueño; let gen; let tarde; let dbModulo;
const crear = async nombre => { const r = await api.post('/api/clients', { fullName: nombre, cutoffDay: 31 }); assert.equal(r.estado, 201, JSON.stringify(r.datos)); return r.datos.id; };
const conPlan = async (id, price = 25) => { const r = await api.post(`/api/clients/${id}/billing-subscriptions`, { beneficiaryClientId: id, payerClientId: id, kind: 'credit', price, startsOn: '2026-08-31' }); assert.equal(r.estado, 201, JSON.stringify(r.datos)); };
const clase = (id, dia, extra = {}) => db`INSERT INTO sessions ${db({ client_id: id, starts_at: `${dia}T10:00:00-05:00`, status: 'completed', ...extra })}`;
const factura = async (id, desde, hasta, line) => { const r = await api.post('/api/billing/invoices', { payerClientId: id, kind: 'credito', cycleStart: desde, cycleEnd: hasta, issuedOn: hasta, lines: [{ beneficiaryClientId: id, ...line }] }); assert.equal(r.estado, 201, JSON.stringify(r.datos)); return r.datos; };
// Una factura puesta directamente en la base, con el importe de una sola clase.
const directa = (numero, id, origin) => db.begin(async tx => {
  const [fila] = await tx`INSERT INTO billing_invoices ${tx({ owner_id: dueño, number: numero, payer_client_id: id, kind: 'credito', origin, cycle_start: '2026-09-30', cycle_end: '2026-10-31', cut_day: 31, issued_on: '2026-10-31', due_on: '2026-10-31', total: 25 })} RETURNING id`;
  await tx`INSERT INTO billing_invoice_lines ${tx({ invoice_id: fila.id, beneficiary_client_id: id, description: 'Sesiones a crédito', quantity: 1, unit_amount: 25, amount: 25 })}`;
});
const emitir = async dia => { return gen.runBillingGeneration(dueño, dia, 21); };
const buscar = async (id, hoy = '2026-12-05') => (await db.begin(tx => tarde.lateCreditClasses(tx, dueño, hoy, 12))).filter(item => item.payerId === id);
const corto = items => items.map(item => [item.reason, item.cycleStart, item.cycleEnd, item.classes, item.amount]);
const avisos = async () => (await api.get('/api/notifications')).datos.filter(item => item.type === 'late_credit');
const resolver = (id, cycleStart, classes, extra = {}) => api.post('/api/billing/credit-late/resolve', { payerClientId: id, beneficiaryClientId: id, cycleStart, classes, ...extra });

before(async () => {
  servidor = await levantar(); process.env.DATABASE_URL = servidor.databaseUrl; process.env.JWT_SECRET = 'secreto-de-pruebas-con-mas-de-treinta-y-dos-caracteres'; process.env.SETUP_TOKEN = SETUP_TOKEN;
  api = cliente(servidor.base); db = postgres(servidor.databaseUrl, { onnotice: () => {} });
  token = (await api.post('/api/auth/setup', CREDENCIALES, { 'x-setup-token': SETUP_TOKEN })).datos.token; api.usarToken(token); dueño = (await db`SELECT id FROM users LIMIT 1`)[0].id;
  gen = await import('../dist/billing-generator.js'); tarde = await import('../dist/credit-late.js'); dbModulo = await import('../dist/db.js');
}, { timeout: 120_000 });
after(async () => { await db?.end({ timeout: 1 }).catch(() => {}); await dbModulo?.sql.end({ timeout: 1 }).catch(() => {}); await servidor?.parar(); });

let ana;
test('CT1) una clase marcada después de emitir la factura sale en la campanita y en Próximas facturas; antes, nada', async () => {
  ana = await crear('Ana Tardía'); await conPlan(ana); await clase(ana, '2026-09-10'); await factura(ana, '2026-08-31', '2026-09-30', { quantity: 1, unitAmount: 25 });
  await clase(ana, '2026-10-05'); await clase(ana, '2026-10-12'); assert.equal((await emitir('2026-10-31')).created.length, 1);
  assert.deepEqual(await buscar(ana), []); assert.deepEqual(await avisos(), []);
  await clase(ana, '2026-10-20'); await clase(ana, '2026-10-21', { status: 'cancelled', cancellation_kind: 'not_rescheduled', cancelled_by: 'client', credit_charge: false });
  assert.deepEqual(corto(await buscar(ana)), [['facturado', '2026-09-30', '2026-10-31', 1, 25]]);
  const [aviso] = await avisos(); assert.equal(aviso.title, 'Sin cobrar: 1 clase de Ana Tardía');
  assert.match(aviso.body, /30-09-2026 → 31-10-2026\. FAC-0002 ya cobró 2 clases de ese ciclo y después se marcó 1 más \(\$25\.00\)/);
  const check = (await api.get('/api/billing/cutover/readiness')).datos.checks.find(item => item.key === 'late-credit'); assert.deepEqual([check.status, check.items.length, check.items[0].classes], ['warn', 1, '1 clase']);
});

test('CT2) no avisa de la carga inicial, del importe del mes puesto en una línea ni de otra cuenta', async () => {
  const mes = await crear('Mes En Una Línea'); await conPlan(mes); for (const dia of ['02', '09', '16']) await clase(mes, `2026-10-${dia}`);
  await factura(mes, '2026-09-30', '2026-10-31', { quantity: 1, unitAmount: 75 }); assert.deepEqual(await buscar(mes), []);
  await clase(mes, '2026-10-23'); assert.deepEqual(corto(await buscar(mes)), [['facturado', '2026-09-30', '2026-10-31', 1, 25]]); assert.equal((await resolver(mes, '2026-09-30', 1)).estado, 200);
  const carga = await crear('Carga Inicial'); await conPlan(carga); for (const dia of ['02', '09']) await clase(carga, `2026-10-${dia}`);
  await directa(900, carga, 'carga_inicial');
  assert.deepEqual(await buscar(carga), []);
  const [otra] = await db`INSERT INTO users (email, password_hash, full_name, role) VALUES ('ajena@prueba.test', 'x', 'Ajena', 'trainer') RETURNING id`;
  assert.deepEqual(await db.begin(tx => tarde.lateCreditClasses(tx, otra.id, '2026-12-05', 12)), []);
});

test('CT3) un mes en $0 entre dos facturas avisa si después aparece una clase; si aún no hay factura posterior, dice que frena las siguientes', async () => {
  const beto = await crear('Beto Hueco'); await conPlan(beto); await clase(beto, '2026-09-10'); await factura(beto, '2026-08-31', '2026-09-30', { quantity: 1, unitAmount: 25 });
  await clase(beto, '2026-10-15');
  const [frena] = await buscar(beto, '2026-11-05'); assert.deepEqual(corto([frena]), [['sin_factura', '2026-09-30', '2026-10-31', 1, 25]]); assert.match(tarde.lateCreditText(frena).body, /no salen solas las siguientes/);
  assert.deepEqual(await buscar(beto, '2026-10-31'), [], 'el día del corte todavía le toca al generador');
  await db`DELETE FROM sessions WHERE client_id = ${beto} AND starts_at > '2026-10-01'`; await clase(beto, '2026-11-10');
  assert.equal((await emitir('2026-11-30')).created.filter(item => item.payerName === 'Beto Hueco').length, 1); assert.deepEqual(await buscar(beto), []);
  await clase(beto, '2026-10-15'); assert.deepEqual(corto(await buscar(beto)), [['facturado', '2026-09-30', '2026-10-31', 1, 25]]);
  assert.equal((await resolver(beto, '2026-09-30', 1)).estado, 200); assert.deepEqual(await buscar(beto), []);
});

test('CT4) resolver: no acepta cantidades que no vio, ni repetir, ni facturas ajenas; y otra clase vuelve a avisar', async () => {
  const otro = await crear('Otro Pagador'); const ajena = await factura(otro, '2026-10-31', '2026-11-30', { quantity: 1, unitAmount: 25 });
  assert.equal((await resolver(ana, '2026-09-30', 2)).estado, 409); assert.equal((await resolver(ana, '2026-09-30', 1, { invoiceId: ajena.id })).estado, 409); assert.equal((await resolver(ana, '2026-09-30', 0)).estado, 400);
  assert.equal((await cliente(servidor.base).post('/api/billing/credit-late/resolve', {})).estado, 401);
  const dos = await Promise.all([resolver(ana, '2026-09-30', 1), resolver(ana, '2026-09-30', 1)]); assert.deepEqual(dos.map(r => r.estado).sort(), [200, 409]);
  assert.deepEqual(await avisos(), []); await clase(ana, '2026-10-27'); assert.deepEqual(corto(await buscar(ana)), [['facturado', '2026-09-30', '2026-10-31', 1, 25]]);
});

test('CT5) en pantalla a 375 px: «Crear factura» llega llena, cobra una vez y quita el aviso; anularla lo devuelve; «No cobrar» lo cierra', async () => {
  const p = await abrirPantalla({ baseApi: servidor.base, token, hash: '#dashboard', ancho: 375 });
  const total = async () => (await api.get('/api/notifications')).datos.length; const alEmpezar = await total();
  const campanita = async () => { p.clic(p.q('#notification-button')); await esperar(() => p.q('.notification-item.late_credit'), { mensaje: 'aviso' }); };
  try {
    await esperar(() => p.q('#notification-count').textContent === String(alEmpezar), { mensaje: 'contador' }); await campanita(); p.clic(p.q('[data-cobrar-tarde]'));
    const form = await esperar(() => p.q('#new-billing-form'), { mensaje: 'formulario' }); const valor = campo => form.querySelector(`[name=${campo}]`).value;
    assert.deepEqual([valor('payerClientId'), valor('kind'), valor('beneficiaryClientId'), valor('quantity'), valor('unitAmount'), valor('description')], [ana, 'clase_suelta', ana, '1', '25', 'Sesiones a crédito del ciclo 30-09-2026 → 31-10-2026']);
    assert.match(p.q('#new-billing-total').textContent, /25\.00/);
    form.dispatchEvent(new p.window.Event('submit', { bubbles: true, cancelable: true }));
    await esperar(async () => !(await avisos()).length, { mensaje: 'aviso resuelto' }); const quedan = await total(); await esperar(() => p.q('#notification-count').textContent === String(quedan), { mensaje: 'contador al día' });
    const sueltas = (await api.get(`/api/billing/invoices?payerId=${ana}`)).datos.invoices.filter(item => item.kind === 'clase_suelta'); assert.deepEqual(sueltas.map(item => item.total), [25]);
    assert.equal((await api.post(`/api/billing/invoices/${sueltas[0].id}/void`, { reason: 'Prueba' })).estado, 200); assert.equal((await avisos()).length, 1, 'anulada: la clase vuelve a estar sin cobrar');
    p.window.confirm = () => true; await campanita(); p.clic(p.q('[data-resolver-tarde]')); await esperar(async () => !(await avisos()).length, { mensaje: 'no cobrar' });
    assert.equal(p.errores.length, 0, p.errores.join(' | '));
  } finally { await p.cerrar(); }
});
