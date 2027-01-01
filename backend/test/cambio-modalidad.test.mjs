// Cambio de paquete a mensualidad con la renovación anulada: ni se vuelve a emitir ni se pide a mano. Y la fecha final de un plan terminado se puede corregir.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import postgres from 'postgres';
import { CREDENCIALES, SETUP_TOKEN, cliente, levantar } from './harness.mjs';
import { abrirPantalla, esperar } from './ui-harness.mjs';

let server; let api; let db; let token; let ownerId; let gen; let dbModulo; let n = 0;
const ok = (r, estado = 201) => { assert.equal(r.estado, estado, JSON.stringify(r.datos)); return r.datos; };
const dia = (d = 0) => new Date(Date.now() - 5 * 3600_000 + d * 86400_000).toISOString().slice(0, 10);

before(async () => {
  server = await levantar(); process.env.DATABASE_URL = server.databaseUrl; process.env.JWT_SECRET = 'secreto-de-pruebas-con-mas-de-treinta-y-dos-caracteres'; process.env.SETUP_TOKEN = SETUP_TOKEN;
  api = cliente(server.base); db = postgres(server.databaseUrl, { onnotice: () => {} });
  token = (await api.post('/api/auth/setup', CREDENCIALES, { 'x-setup-token': SETUP_TOKEN })).datos.token; api.usarToken(token);
  ownerId = (await db`SELECT id FROM users LIMIT 1`)[0].id;
  gen = await import('../dist/billing-generator.js'); dbModulo = await import('../dist/db.js');
}, { timeout: 90_000 });
after(async () => { await db?.end({ timeout: 1 }).catch(() => {}); await dbModulo?.sql.end({ timeout: 1 }).catch(() => {}); await server?.parar(); });

const persona = async () => ok(await api.post('/api/clients', { fullName: `Cambia ${n += 1}`, email: `cambia-${n}@prueba.test`, cutoffDay: 1 })).id;
const linea = async (id, kind, startsOn, endsOn = null, payer = id) => ok(await api.post(`/api/clients/${id}/billing-subscriptions`, { beneficiaryClientId: id, payerClientId: payer, kind, startsOn, endsOn,
  price: kind === 'package' ? 420 : 360, sessionsReference: 12, ...(kind === 'package' ? { cycleDays: 35 } : {}) }));
const factura = async (ids, cycleStart, cycleEnd, anulada = false, kind = 'paquete') => {
  const f = ok(await api.post('/api/billing/invoices', { payerClientId: ids[0], kind, cycleStart, cycleEnd, issuedOn: cycleStart, lines: ids.map(id => ({ beneficiaryClientId: id, unitAmount: 420, description: 'Plan' })) }));
  if (anulada) assert.ok((await api.post(`/api/billing/invoices/${f.id}/void`, { reason: 'Cambió de modalidad' })).estado < 300);
};
// Como Sara: paquete con renovación del 29-12 y mensualidad desde el 01-01.
const caso = async ({ fin = '2026-12-31', anulada = true, nueva = '2027-01-01' } = {}) => {
  const id = await persona(); const paquete = await linea(id, 'package', '2026-11-24', fin);
  await factura([id], '2026-11-24', '2026-12-29'); if (anulada) await factura([id], '2026-12-29', '2027-02-02', true);
  if (nueva) await linea(id, 'monthly', nueva);
  return { id, paquete };
};
const plan = async (id, hoy, kind = 'paquete', horizonte = 0) => (await db.begin(tx => gen.planBillingGeneration(tx, ownerId, hoy, horizonte, 12))).filter(i => i.payerId === id && i.kind === kind).map(i => [i.status, i.cycleStart, i.total]);

test('con la renovación anulada y la mensualidad a continuación, el ciclo del paquete no se pide a mano ni se vuelve a emitir', async () => {
  const { id } = await caso();
  for (const hoy of ['2026-12-29', '2026-12-30', '2027-01-01', '2027-03-15']) assert.deepEqual(await plan(id, hoy), [], hoy);
  await factura([id], '2027-01-01', '2027-02-01', false, 'mensual');
  assert.deepEqual(await plan(id, '2027-02-01', 'mensual'), [['emitir', '2027-02-01', 360]], 'la mensualidad sigue normal');
});

test('también de mensualidad a paquete', async () => {
  const id = await persona(); await linea(id, 'monthly', '2026-11-01', '2026-12-04');
  await factura([id], '2026-11-01', '2026-12-01', false, 'mensual'); await factura([id], '2026-12-01', '2027-01-01', true, 'mensual'); await linea(id, 'package', '2026-12-05');
  assert.deepEqual(await plan(id, '2026-12-10', 'mensual'), []);
});

test('el aviso se mantiene cuando puede faltar un cobro', async () => {
  const pide = [['omitida', '2026-12-29', 420]];
  assert.deepEqual(await plan((await caso({ anulada: false })).id, '2027-01-01'), pide, 'la renovación nunca se hizo');
  assert.deepEqual(await plan((await caso({ nueva: null })).id, '2026-12-31'), pide, 'no hay plan que lo continúe');
  assert.deepEqual(await plan((await caso({ nueva: '2027-01-10' })).id, '2027-01-11'), pide, 'quedan días sin plan');
  assert.deepEqual(await plan((await caso({ fin: null })).id, '2027-01-01'), pide, 'el paquete sigue abierto');
  const { id } = await caso(); await linea(id, 'package', '2027-03-01'); assert.deepEqual(await plan(id, '2027-03-01'), pide, 'volvió a paquete');
});

test('en una familia solo sale de la factura quien cambió de modalidad', async () => {
  const a = await persona(); const b = await persona();
  await linea(a, 'package', '2026-11-24'); await linea(b, 'package', '2026-11-24', '2026-12-31', a);
  await factura([a, b], '2026-11-24', '2026-12-29'); await factura([a, b], '2026-12-29', '2027-02-02', true); await linea(b, 'monthly', '2027-01-01', null, a);
  assert.deepEqual(await plan(a, '2026-12-29'), [['emitir', '2026-12-29', 420]]);
});

test('con clases fuera de ciclo por cobrar, el aviso se mantiene y dice cuáles', async () => {
  const id = await persona(); await linea(id, 'package', '2026-10-20', '2026-12-31');
  await factura([id], '2026-10-20', '2026-11-24'); await linea(id, 'monthly', '2027-01-01'); await factura([id], '2026-12-29', '2027-02-02', true);
  await db`INSERT INTO client_package_pauses (client_id, starts_on, resumed_on, days_frozen, status) VALUES (${id}, '2026-11-20', '2026-12-10', 20, 'resumed')`;
  await db`INSERT INTO sessions (client_id, starts_at, status) VALUES (${id}, '2026-12-15T10:00:00-05:00', 'completed')`;
  const [f] = (await db.begin(tx => gen.planBillingGeneration(tx, ownerId, '2027-01-01', 0, 12))).filter(i => i.payerId === id && i.kind === 'paquete');
  assert.equal(f?.status, 'omitida'); assert.match(f.reason, /1 clase fuera de ciclo/);
});

test('375 px: un plan terminado permite cambiar su fecha final desde el historial, y solo eso', async () => {
  const id = await persona(); const l = await linea(id, 'package', dia(-60), dia(-2));
  const p = await abrirPantalla({ baseApi: server.base, ancho: 375, token });
  try {
    await esperar(() => p.evaluar('data.clients?.length > 0'), { mensaje: 'datos' });
    p.evaluar(`editClient(data.clients.find(c => c.id === ${JSON.stringify(id)}))`);
    const boton = await esperar(() => p.q(`.declarative-billing-history [data-close-billing="${l.id}"]`), { mensaje: 'botón' });
    assert.equal(boton.textContent, 'Cambiar fecha final');
    assert.equal(boton.closest('article').querySelectorAll('button, input').length, 1);
    boton.click();
    const campo = p.q('#billing-close-form [name=endsOn]'); assert.deepEqual([campo.value, campo.min], [dia(-2), dia(-60)]);
    campo.value = dia(-5); p.q('#billing-close-form').dispatchEvent(new p.window.Event('submit', { bubbles: true, cancelable: true }));
    await esperar(async () => (await db`SELECT ends_on::text AS f FROM billing_subscriptions WHERE id = ${l.id}`)[0].f === dia(-5), { mensaje: 'fecha guardada' });
    await esperar(() => /Fecha final actualizada/.test(p.q('.toast')?.textContent || ''), { mensaje: 'aviso' });
    assert.deepEqual(p.errores, []);
  } finally { await p.cerrar(); }
});
