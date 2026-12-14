// Pausas (decisión de Joel, 11-12-2026): la pausa NO mueve el día de corte, que fija quien entrena. Un ciclo que empieza
// en pausa se salta; las clases que la persona toma desde su reactivación hasta el fin de ese ciclo se cobran prorrateadas
// (precio del concepto ÷ clases del concepto) en la siguiente factura. A crédito se factura lo ya dado, como siempre.
// Fechas literales con el reloj inyectado, salvo la prueba de la ruta de reanudar (usa "hoy" real y fechas relativas).
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import postgres from 'postgres';
import { CREDENCIALES, SETUP_TOKEN, cliente, levantar } from './harness.mjs';

let servidor; let api; let db; let ownerId; let gen; let dbModulo; const id = {};
const nuevo = async (nombre, corte, extra = {}) => { const r = await api.post('/api/clients', { fullName: nombre, cutoffDay: corte, ...extra }); assert.equal(r.estado, 201); id[nombre] = r.datos.id; };
const linea = async (b, p, kind, price, startsOn, extra = {}) => { const r = await api.post(`/api/clients/${id[b]}/billing-subscriptions`, { beneficiaryClientId: id[b], payerClientId: id[p], kind, price, startsOn, ...extra }); assert.equal(r.estado, 201, JSON.stringify(r.datos)); };
const factura = async (payer, kind, a, b, lines, extra = {}) => { const r = await api.post('/api/billing/invoices', { payerClientId: id[payer], kind, cycleStart: a, cycleEnd: b, issuedOn: kind === 'credito' ? b : a, ...extra, lines: lines.map(([n, unitAmount, description]) => ({ beneficiaryClientId: id[n], unitAmount, description })) }); assert.equal(r.estado, 201, JSON.stringify(r.datos)); };
const plan = (hoy, horizonte = 0, hora = 12) => db.begin(tx => gen.planBillingGeneration(tx, ownerId, hoy, horizonte, hora));
const sesion = (nombre, fecha) => db`INSERT INTO sessions (client_id, starts_at, status) VALUES (${id[nombre]}, ${fecha}::timestamptz, 'completed')`;

before(async () => {
  servidor = await levantar();
  process.env.DATABASE_URL = servidor.databaseUrl; process.env.JWT_SECRET = 'secreto-de-pruebas-con-mas-de-treinta-y-dos-caracteres'; process.env.SETUP_TOKEN = SETUP_TOKEN;
  api = cliente(servidor.base);
  db = postgres(servidor.databaseUrl, { onnotice: () => {}, max: 6 });
  await api.post('/api/auth/setup', CREDENCIALES, { 'x-setup-token': SETUP_TOKEN });
  const login = await api.post('/api/auth/login', { email: CREDENCIALES.email, password: CREDENCIALES.password });
  api.usarToken(login.datos.token);
  [{ id: ownerId }] = await db`SELECT id FROM users WHERE email = ${CREDENCIALES.email}`;
  gen = await import('../dist/billing-generator.js'); dbModulo = await import('../dist/db.js');
  await nuevo('Ana', 15); await nuevo('Julio', 31);
  await linea('Ana', 'Ana', 'monthly', 200, '2026-09-01', { sessionsReference: 8 }); await factura('Ana', 'mensual', '2026-10-15', '2026-11-15', [['Ana', 200, 'Mensualidad']]);
  await linea('Julio', 'Julio', 'credit', 25, '2026-08-31'); await factura('Julio', 'credito', '2026-08-31', '2026-09-30', [['Julio', 25, 'Sesiones a crédito']]);
}, { timeout: 90_000 });
after(async () => { await db?.end({ timeout: 1 }).catch(() => {}); await dbModulo?.sql.end({ timeout: 1 }).catch(() => {}); await servidor?.parar(); });

test('pausa 20-10 → reactivada 05-12: el día de corte sigue en 15 y el ciclo que empezó en pausa (15-11) no genera factura', async () => {
  await db`UPDATE clients SET status = 'active' WHERE id = ${id.Ana}`;
  await db`INSERT INTO client_package_pauses (client_id, starts_on, resumed_on, days_frozen, status) VALUES (${id.Ana}, '2026-10-20', '2026-12-05', 46, 'resumed')`;
  assert.equal((await db`SELECT billing_cutoff_day AS d FROM clients WHERE id = ${id.Ana}`)[0].d, 15, 'la pausa no mueve el corte');
  assert.equal((await plan('2026-11-15', 40)).filter(i => i.payerId === id.Ana && i.cycleStart === '2026-11-15').length, 0, 'el 15-11 empezó en pausa: no se factura');
});

test('clases fuera de ciclo: las 3 clases del 06, 08 y 10 de diciembre se cobran en la factura del 15-12, a $25 (200 ÷ 8); la del 02-12 (antes de reactivar) no', async () => {
  await sesion('Ana', '2026-12-02T10:00:00-05:00');
  await sesion('Ana', '2026-12-06T10:00:00-05:00');
  await sesion('Ana', '2026-12-08T10:00:00-05:00');
  await sesion('Ana', '2026-12-10T10:00:00-05:00');
  const f = (await plan('2026-12-15')).find(i => i.payerId === id.Ana);
  assert.deepEqual([f.status, f.cycleStart, f.cycleEnd], ['emitir', '2026-12-15', '2027-01-15']);
  const extra = f.lines.find(l => l.lineType === 'sesion');
  assert.deepEqual([extra.quantity, extra.unitAmount, extra.amount], [3, 25, 75]);
  assert.equal(f.total, 275);
});

test('emitir la factura cobra las clases una sola vez, y anularla las devuelve a pendientes', async () => {
  const r = await gen.runBillingGeneration(ownerId, '2026-12-15', 12);
  assert.equal(r.created.filter(c => c.payerName === 'Ana').length, 1);
  assert.equal((await db`SELECT count(*)::int AS n FROM billing_invoice_lines l JOIN billing_invoices i ON i.id = l.invoice_id
    WHERE i.payer_client_id = ${id.Ana} AND i.cycle_start = '2026-12-15' AND l.line_type = 'sesion'`)[0].n, 1);
  assert.equal((await plan('2026-12-15')).filter(i => i.payerId === id.Ana && i.status === 'emitir').length, 0, 'ya emitida: no vuelve a salir');
  await db`UPDATE billing_invoices SET status = 'anulada', void_reason = 'prueba', voided_at = now() WHERE payer_client_id = ${id.Ana} AND cycle_start = '2026-12-15'`;
  const otra = (await plan('2026-12-15')).find(i => i.payerId === id.Ana);
  assert.equal(otra.total, 275, 'con la factura anulada, las clases vuelven a cobrarse');
});

test('fuera de ciclo: si la factura siguiente sale omitida, el aviso dice qué clases agregar a mano', async () => {
  // Con la del 15-12 anulada, el 16-12 ya es tarde para emitirla sola: sale omitida y se crea a mano.
  const f = (await plan('2026-12-16')).find(i => i.payerId === id.Ana && i.cycleStart === '2026-12-15');
  assert.equal(f.status, 'omitida');
  assert.match(f.reason, /se crea a mano\. Agrega a mano 3 clases fuera de ciclo de Ana \(05-12-2026 → 15-12-2026\)\.$/);
});

test('reanudar por la ruta: acepta la fecha que declara quien entrena, no mueve el corte y rechaza fechas futuras', async () => {
  const [{ hoy }] = await db`SELECT (now() AT TIME ZONE 'America/Panama')::date::text AS hoy`;
  const mas = d => { const x = new Date(`${hoy}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + d); return x.toISOString().slice(0, 10); };
  await nuevo('Berta', 15);
  await linea('Berta', 'Berta', 'monthly', 150, mas(-40));
  await factura('Berta', 'mensual', mas(-20), mas(10), [['Berta', 150, 'Mensualidad']]);
  await db`UPDATE clients SET status = 'paused' WHERE id = ${id.Berta}`;
  const [pausa] = await db`INSERT INTO client_package_pauses (client_id, starts_on, status) VALUES (${id.Berta}, ${mas(-10)}, 'active') RETURNING id`;
  const futura = await api.post(`/api/client-pauses/${pausa.id}/resume`, { resumedOn: mas(1) });
  assert.equal(futura.estado, 400);
  const r = await api.post(`/api/client-pauses/${pausa.id}/resume`, { resumedOn: mas(-3) });
  assert.equal(r.estado, 200, JSON.stringify(r.datos));
  const [fila] = await db`SELECT resumed_on::text AS r, days_frozen AS d, status FROM client_package_pauses WHERE id = ${pausa.id}`;
  assert.deepEqual([fila.r, fila.d, fila.status], [mas(-3), 7, 'resumed']);
  assert.equal((await db`SELECT billing_cutoff_day AS d FROM clients WHERE id = ${id.Berta}`)[0].d, 15);
  assert.equal((await db`SELECT status FROM clients WHERE id = ${id.Berta}`)[0].status, 'active');
});

test('A CRÉDITO: Julio en pausa o inactivo igual recibe la factura de lo ya dado (cumplidas + cancelación cobrada) al cerrar el ciclo', async () => {
  const ses = (f, status = 'completed', e = {}) => db`INSERT INTO sessions (client_id, starts_at, status, cancellation_kind, cancelled_by, credit_charge) VALUES (${id.Julio}, ${f}::timestamptz, ${status}, ${e.kind ?? null}, ${e.by ?? null}, ${e.cargo ?? false})`;
  for (const f of ['2026-10-02', '2026-10-06', '2026-10-13']) await ses(`${f}T10:00:00-05:00`);
  await ses('2026-10-16T10:00:00-05:00', 'cancelled', { kind: 'not_rescheduled', by: 'client', cargo: true });
  for (const estado of ['paused', 'inactive']) {
    await db`UPDATE clients SET status = ${estado} WHERE id = ${id.Julio}`;
    const j = (await plan('2026-10-31', 0, 21)).find(i => i.payerId === id.Julio);
    assert.deepEqual([j.status, j.total, j.dueOn], ['emitir', 100, '2026-11-01'], `con el cliente ${estado}: 4 clases × $25`);
  }
  assert.equal((await plan('2026-10-20', 20)).filter(i => i.payerId === id.Julio).length, 0);
  const r = await gen.runBillingGeneration(ownerId, '2026-10-31', 21);
  assert.equal(r.created.filter(c => c.payerName === 'Julio').length, 1);
});
