// El sistema anterior de cobros y saldos de clases se retiró del código (29-11-2026). Ningún flujo escribe ya en sus
// tablas (invoices, session_packages, invoice_payments, billing_credits), que quedan solo como historial de consulta.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import postgres from 'postgres';
import { CREDENCIALES, SETUP_TOKEN, cliente, levantar } from './harness.mjs';

let servidor; let api; let db; let hoy;
before(async () => {
  servidor = await levantar();
  api = cliente(servidor.base);
  db = postgres(servidor.databaseUrl, { onnotice: () => {}, max: 4 });
  await api.post('/api/auth/setup', CREDENCIALES, { 'x-setup-token': SETUP_TOKEN });
  const login = await api.post('/api/auth/login', { email: CREDENCIALES.email, password: CREDENCIALES.password });
  api.usarToken(login.datos.token);
  hoy = (await db`SELECT (now() AT TIME ZONE 'America/Panama')::date::text AS d`)[0].d;
}, { timeout: 120_000 });
after(async () => { await db?.end({ timeout: 1 }).catch(() => {}); await servidor?.parar(); });

const tablasViejas = async () => (await db`SELECT (SELECT count(*)::int FROM invoices) AS facturas, (SELECT count(*)::int FROM session_packages) AS paquetes,
  (SELECT count(*)::int FROM invoice_payments) AS cobros, (SELECT count(*)::int FROM billing_credits) AS creditos`)[0];

test('el motor por defecto es el nuevo y ya no expone el estado del sistema anterior', async () => {
  const r = await api.get('/api/billing/engine-status');
  assert.equal(r.datos.state, 'new');
  assert.equal(r.datos.newWrites, true);
  assert.equal('legacyWrites' in r.datos, false);
});

test('cancelar o editar una clase a crédito no toca la factura vieja', async () => {
  const c = await api.post('/api/clients', { fullName: 'Julio a crédito', billingModel: 'monthly', standardPrice: 275, monthlySessionTarget: 12, creditSessionPrice: 25, cutoffDay: 31, paymentMode: 'no_anticipado' });
  assert.equal(c.estado, 201, JSON.stringify(c.datos));
  const [factura] = await db`INSERT INTO invoices (client_id, billed_for_client_id, concept, amount, due_on, status) VALUES (${c.datos.id}, ${c.datos.id}, 'Mensualidad', 0, ${hoy}, 'pending') RETURNING id`;
  const lote = await api.post('/api/sessions/batch', { clientId: c.datos.id, startsAt: [new Date(Date.now() - 20 * 60_000).toISOString()], durationMinutes: 30, mode: 'Presencial' });
  assert.equal((await api.delete(`/api/sessions/${lote.datos.sesiones[0].id}?rescheduled=false`)).estado, 200);
  const editada = await api.patch(`/api/sessions/${lote.datos.sesiones[0].id}/cancellation`, { cancelledBy: 'client', rescheduled: false, resolution: 'none', creditCharge: true });
  assert.equal(editada.estado, 200, JSON.stringify(editada.datos));
  assert.equal(editada.datos.session.credit_charge, true, 'la cancelación queda cobrable para su factura a crédito');
  assert.equal(Number((await db`SELECT amount FROM invoices WHERE id = ${factura.id}`)[0].amount), 0, 'la factura heredada queda intacta');
});

test('alta y cambio a un plan de paquete, marcar, cancelar y reactivar no escriben en las tablas viejas', async () => {
  const antes = await tablasViejas();
  const plan = await api.post('/api/plans', { name: 'Paquete de 8', billingModel: 'package', price: 280, sessionsIncluded: 8 });
  assert.equal(plan.estado, 201, JSON.stringify(plan.datos));
  const alta = await api.post('/api/clients', { fullName: 'Con paquete', planId: plan.datos.id, cutoffDay: 15 });
  assert.equal(alta.estado, 201, JSON.stringify(alta.datos));
  const suelto = await api.post('/api/clients', { fullName: 'Sin plan', cutoffDay: 15 });
  assert.equal((await api.patch(`/api/clients/${suelto.datos.id}/plan`, { planId: plan.datos.id, cutoffDay: 15 })).estado, 200);
  const lote = await api.post('/api/sessions/batch', { clientId: alta.datos.id, startsAt: [new Date(Date.now() - 3 * 86400_000).toISOString(), new Date(Date.now() - 2 * 86400_000).toISOString()], durationMinutes: 60, mode: 'Presencial' });
  const [dada, perdida] = lote.datos.sesiones;
  const marcada = await api.post(`/api/sessions/${dada.id}/complete`, {});
  assert.equal(marcada.estado, 200);
  assert.equal(marcada.datos.billing, undefined, 'marcar ya no anuncia un descuento');
  assert.equal((await api.patch(`/api/sessions/${dada.id}/compliance`, { outcome: 'scheduled', completionPercent: 0 })).datos.status, 'scheduled');
  assert.equal((await api.delete(`/api/sessions/${perdida.id}?rescheduled=false`)).estado, 200);
  assert.equal((await api.post(`/api/sessions/${perdida.id}/reactivate`, {})).estado, 200);
  assert.deepEqual(await tablasViejas(), antes, 'ninguna escritura en el sistema anterior');
});

test('las rutas del sistema anterior ya no existen', async () => {
  const c = (await api.post('/api/clients', { fullName: 'Rutas viejas', cutoffDay: 15 })).datos.id;
  const antes = await tablasViejas();
  const falso = '00000000-0000-4000-8000-000000000000';
  for (const [metodo, ruta] of [['get', '/api/packages'], ['post', '/api/packages'], ['post', `/api/packages/${falso}/renew`], ['patch', `/api/packages/${falso}/reschedule`], ['delete', `/api/packages/${falso}`],
    ['get', `/api/clients/${c}/balances`], ['post', '/api/billing/recurring/generate'], ['get', '/api/billing/cycle'], ['post', '/api/maintenance/fix-cycles'], ['post', '/api/maintenance/cerrar-zoho-viejas'],
    ['get', `/api/reports/account-statement.pdf?clientId=${c}&from=2026-01-01&to=2026-12-31`], ['get', '/api/reports/accounts-receivable.csv']]) {
    const r = metodo === 'get' ? await api.get(ruta) : metodo === 'post' ? await api.post(ruta, { clientId: c, totalSessions: 4, amount: 100 }) : metodo === 'patch' ? await api.patch(ruta, {}) : await api.delete(ruta);
    assert.equal(r.estado, 404, `${metodo} ${ruta}`);
  }
  assert.deepEqual(await tablasViejas(), antes);
});

test('X-019: el descuento por cancelación de la entrenadora se rechaza (409) y no deja un crédito huérfano', async () => {
  const c = await api.post('/api/clients', { fullName: 'Descuento', billingModel: 'monthly', standardPrice: 160, monthlySessionTarget: 8, cutoffDay: 15 });
  const lote = await api.post('/api/sessions/batch', { clientId: c.datos.id, startsAt: [new Date(Date.now() + 3 * 86400_000).toISOString(), new Date(Date.now() + 4 * 86400_000).toISOString()], durationMinutes: 30, mode: 'Presencial' });
  const [primera, segunda] = lote.datos.sesiones;
  const cancelar = await api.delete(`/api/sessions/${primera.id}?rescheduled=false&by=trainer&resolution=discount&amount=20`);
  assert.equal(cancelar.estado, 409);
  assert.match(cancelar.datos.error, /descuento por clase cancelada por la entrenadora todavía no se aplica en la facturación nueva/);
  assert.equal((await api.delete(`/api/sessions/${segunda.id}?rescheduled=false&by=trainer&resolution=none`)).estado, 200, 'sin descuento sigue funcionando');
  assert.equal((await db`SELECT count(*)::int AS n FROM billing_credits WHERE client_id = ${c.datos.id}`)[0].n, 0);
});

test('X-020: editar una cancelación o reactivar una sesión no borra créditos heredados', async () => {
  const c = await api.post('/api/clients', { fullName: 'Heredado', billingModel: 'monthly', standardPrice: 160, monthlySessionTarget: 8, cutoffDay: 15 });
  const lote = await api.post('/api/sessions/batch', { clientId: c.datos.id, startsAt: [new Date(Date.now() - 2 * 86400_000).toISOString()], durationMinutes: 30, mode: 'Presencial' });
  const sesion = lote.datos.sesiones[0].id;
  assert.equal((await api.delete(`/api/sessions/${sesion}?rescheduled=false&by=trainer&resolution=none`)).estado, 200);
  // Una sesión que quedó marcada con descuento en la etapa anterior, con su crédito pendiente.
  await db`UPDATE sessions SET cancellation_resolution = 'discount' WHERE id = ${sesion}`;
  await db`INSERT INTO billing_credits (client_id, session_id, concept, amount) VALUES (${c.datos.id}, ${sesion}, 'heredado', 20)`;
  const editar = await api.patch(`/api/sessions/${sesion}/cancellation`, { cancelledBy: 'trainer', rescheduled: false, resolution: 'none' });
  assert.equal(editar.estado, 200, JSON.stringify(editar.datos));
  assert.equal((await db`SELECT count(*)::int AS n FROM billing_credits WHERE session_id = ${sesion}`)[0].n, 1, 'al editar queda intacto');
  assert.equal((await api.post(`/api/sessions/${sesion}/reactivate`, {})).estado, 200);
  assert.equal((await db`SELECT count(*)::int AS n FROM billing_credits WHERE session_id = ${sesion}`)[0].n, 1, 'y al reactivar también');
});
