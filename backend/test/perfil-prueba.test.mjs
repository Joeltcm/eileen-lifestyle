// Perfil de prueba: portal completo, sin dinero y sin contar en nada real. Datos inventados.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import postgres from 'postgres';
import { CREDENCIALES, SETUP_TOKEN, cliente, levantar } from './harness.mjs';
import { abrirPantalla, esperar } from './ui-harness.mjs';

let servidor; let api; let db; let token; let prueba; let real; let portal; let tokenPortal;
const en = horas => new Date(Date.now() + horas * 3600_000).toISOString();
const crear = async extra => { const r = await api.post('/api/clients', { cutoffDay: 15, ...extra }); assert.equal(r.estado, 201, JSON.stringify(r.datos)); return r.datos; };
const agendar = async (clientId, startsAt) => { const r = await api.post('/api/sessions', { clientId, startsAt, durationMinutes: 60 }); assert.equal(r.estado, 201, JSON.stringify(r.datos)); return r.datos; };
const medir = clientId => api.post('/api/inbody', { clientId, testedAt: '2026-12-01T17:00:00.000Z', deviceModel: 'H40', values: { weightKg: 70, skeletalMuscleMassKg: 29, percentBodyFat: 24, bodyFatMassKg: 17, bmi: 24 }, confidence: {}, extractionStatus: 'ready' });
const darAcceso = async (clientId, correo) => {
  assert.equal((await api.patch(`/api/clients/${clientId}`, { fullName: `Nombre ${correo}`, email: correo })).estado, 200);
  const enlace = await api.post(`/api/clients/${clientId}/access-link`, {}); const clave = String(enlace.datos.url).split('acceso=')[1];
  const r = await cliente(servidor.base).post(`/api/auth/access-link/${clave}`, { password: 'clave-de-prueba-larga' }); assert.ok(r.estado < 300, JSON.stringify(r.datos));
  const p = cliente(servidor.base); p.usarToken(r.datos.token); return [p, r.datos.token];
};

before(async () => {
  servidor = await levantar(); api = cliente(servidor.base); db = postgres(servidor.databaseUrl, { onnotice: () => {} });
  token = (await api.post('/api/auth/setup', CREDENCIALES, { 'x-setup-token': SETUP_TOKEN })).datos.token; api.usarToken(token);
  prueba = await crear({ fullName: 'Perfil Inventado', test: true, birthDate: new Date().toISOString().slice(0, 10).replace(/^\d{4}/, '1990') }); real = await crear({ fullName: 'Persona Real' });
  [portal, tokenPortal] = await darAcceso(prueba.id, 'perfil@prueba.test');
}, { timeout: 120_000 });
after(async () => { await db?.end({ timeout: 1 }).catch(() => {}); await servidor?.parar(); });

test('PP1) nace sin plan ni precio; no acepta plan ni ser demo a la vez', async () => {
  assert.deepEqual([prueba.service_mode, prueba.plan_id, prueba.billing_model, Number(prueba.standard_price)], ['test', null, 'single', 0]);
  assert.equal((await db`SELECT count(*)::int AS n FROM memberships WHERE client_id = ${prueba.id}`)[0].n, 0);
  assert.equal((await api.post('/api/clients', { fullName: 'Mezcla', test: true, demo: true })).estado, 409);
  const plan = (await api.post('/api/plans', { name: 'Mensual', billingModel: 'monthly', price: 100, sessionsIncluded: 8 })).datos;
  assert.equal((await api.post('/api/clients', { fullName: 'Mezcla', test: true, planId: plan.id })).estado, 409);
  const cambio = await api.patch(`/api/clients/${prueba.id}/plan`, { planId: plan.id, cutoffDay: 15 }); assert.equal(cambio.estado, 409, JSON.stringify(cambio.datos)); assert.match(cambio.datos.error, /perfil de prueba/);
});

test('PP2) ninguna factura, pago ni concepto se puede guardar a su nombre, ni como pagador ni como beneficiario', async () => {
  const rechaza = r => { assert.equal(r.estado, 409, JSON.stringify(r.datos)); assert.match(r.datos.error, /perfiles de prueba/); };
  const factura = (payerClientId, beneficiaryClientId) => api.post('/api/billing/invoices', { payerClientId, kind: 'mensual', cycleStart: '2026-12-15', issuedOn: '2026-12-15', lines: [{ beneficiaryClientId, unitAmount: 50, description: 'Clases' }] });
  rechaza(await factura(prueba.id, prueba.id)); rechaza(await factura(real.id, prueba.id));
  rechaza(await api.post('/api/billing/payments', { payerClientId: prueba.id, amount: 10, method: 'Efectivo', paidOn: '2026-12-15' }));
  assert.equal((await factura(real.id, real.id)).estado, 201, 'la facturación normal sigue igual');
  assert.equal((await db`SELECT count(*)::int AS n FROM billing_invoices`)[0].n, 1, 'una rechazada no deja nada a medias');
});

test('PP3) su portal es el completo: clases, InBody, rutinas y horarios, no el recortado de demo', async () => {
  await agendar(prueba.id, en(30)); assert.ok((await medir(prueba.id)).estado < 300);
  assert.equal((await api.post('/api/routines', { title: 'Rutina inventada', sessionsPerWeek: 1, clientId: prueba.id, exercises: [{ name: 'Sentadilla' }] })).estado, 201);
  const r = (await portal.get('/api/portal/summary')).datos;
  assert.ok(!r.demo); assert.equal(r.sessions.length, 1); assert.equal(r.assessments.length, 1); assert.equal(r.routines.length, 1); assert.equal(r.invoices.length, 0);
  assert.ok(r.busySlots.some(slot => slot.is_mine));
});

test('PP4) no ocupa horarios de clientes reales ni aparece en los reportes, avisos y asistencia de la entrenadora', async () => {
  const [portalReal] = await darAcceso(real.id, 'real@prueba.test'); await agendar(real.id, en(40));
  const ocupados = (await portalReal.get('/api/portal/summary')).datos.busySlots; assert.equal(ocupados.length, 1); assert.equal(ocupados[0].is_mine, true);
  await agendar(prueba.id, en(0.5)); const vieja = await agendar(prueba.id, en(-5));
  await portal.post('/api/portal/weight-logs', { weight: 70 });
  const [rutina] = (await portal.get('/api/portal/summary')).datos.routines;
  const hoy = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Panama' }).format(new Date());
  const hecha = await portal.post('/api/portal/routine-completions', { routineId: rutina.id, completedOn: hoy, completionPercent: 100 }); assert.ok(hecha.estado < 300, JSON.stringify(hecha.datos));
  assert.doesNotMatch(JSON.stringify((await api.get('/api/notifications')).datos), /perfil@prueba/);
  assert.equal((await db`SELECT count(*)::int AS n FROM routine_activity_notifications WHERE client_id = ${prueba.id}`)[0].n, 0);
  const ids = JSON.stringify((await api.get(`/api/trainings/daily?date=${hoy}`)).datos); assert.ok(!ids.includes(prueba.id)); assert.ok(ids.includes(real.id));
  assert.ok(!JSON.stringify((await api.get('/api/birthdays')).datos).includes(prueba.id));
  assert.ok((await api.get('/api/sessions')).datos.some(s => s.id === vieja.id && s.de_prueba === true), 'en la agenda sí se ve, para poder marcarla');
});

test('PP5) de demo a prueba conserva los datos y abre el portal completo; un cliente real no se puede pasar', async () => {
  const demo = await crear({ fullName: 'Demo Que Cambia', demo: true, demoRoutineLimit: 2 }); await medir(demo.id); const [p] = await darAcceso(demo.id, 'demo@prueba.test');
  assert.ok((await p.get('/api/portal/summary')).datos.demo, 'antes: portal recortado');
  assert.equal((await api.post(`/api/clients/${real.id}/test`, {})).estado, 409);
  const r = await api.post(`/api/clients/${demo.id}/test`, {}); assert.equal(r.estado, 200, JSON.stringify(r.datos)); assert.equal(r.datos.service_mode, 'test');
  const resumen = (await p.get('/api/portal/summary')).datos; assert.ok(!resumen.demo); assert.equal(resumen.assessments.length, 1);
  assert.equal((await api.post(`/api/clients/${demo.id}/test`, {})).estado, 409);
});

test('PP6) en pantalla: etiqueta, sin secciones de dinero, fuera del Resumen; alta y paso desde demo', async () => {
  const demo = await crear({ fullName: 'Demo Pantalla', demo: true });
  const p = await abrirPantalla({ baseApi: servidor.base, token, hash: '#clients', ancho: 375 });
  try {
    await esperar(() => p.q(`[data-client="${prueba.id}"]`), { mensaje: 'lista de clientes' });
    assert.match(p.q('.prueba-label').textContent, /PERFIL DE PRUEBA/);
    const total = (await api.get('/api/clients')).datos; const reales = total.filter(c => c.service_mode !== 'test').length; assert.ok(reales < total.length);
    assert.match(p.q('#client-trend').textContent, new RegExp(`^${reales} expedientes`)); assert.doesNotMatch(p.q('#progress-list').textContent + p.q('#alerts').textContent, /perfil@prueba/);
    p.window.eval(`clientDetail(${JSON.stringify(prueba.id)})`); const texto = p.q('dialog, #modal').textContent;
    assert.match(texto, /Activa su acceso y entra al portal/); assert.match(texto, /VIAJES/); assert.match(texto, /ASISTENCIA MENSUAL/); assert.doesNotMatch(texto, /FACTURACIÓN|factura automática|Agregar concepto|RUTINAS SUELTAS|Pasar a modo demo/);
    p.window.eval(`editClient(data.clients.find(c => c.id === ${JSON.stringify(prueba.id)}))`); assert.equal(p.q('#edit-client-form [name="planId"]'), null); assert.equal(p.q('#edit-client-form .declarative-billing'), null);
    p.q('#edit-client-form [name="phone"]').value = '6000-0000'; p.q('#edit-client-form').requestSubmit(); await esperar(() => /actualizado/.test(p.qa('.toast').map(t => t.textContent).join()), { mensaje: 'se puede guardar' });
    p.window.confirm = () => true; p.window.eval(`clientDetail(${JSON.stringify(demo.id)})`); p.clic(p.q('[data-demo-test]'));
    await esperar(() => /PERFIL DE PRUEBA/.test(p.q('dialog, #modal').textContent), { mensaje: 'demo convertido' });
    p.window.eval('newClient()'); const form = p.q('#client-form'); const marcar = nombre => { form.querySelector(`[name="${nombre}"]`).checked = true; form.querySelector(`[name="${nombre}"]`).dispatchEvent(new p.window.Event('change')); };
    marcar('demo'); marcar('test'); assert.equal(form.querySelector('[name="demo"]').checked, false); assert.equal(p.q('#client-plan').required, false); assert.equal(p.q('#demo-client-fields').hidden, true);
    form.querySelector('[name="name"]').value = 'Alta De Prueba'; form.requestSubmit(); await esperar(() => /Alta De Prueba/.test(p.q('#client-grid').textContent), { mensaje: 'alta' });
    assert.equal((await api.get('/api/clients')).datos.find(c => c.full_name === 'Alta De Prueba').service_mode, 'test');
    assert.equal(p.errores.length, 0, p.errores.join(' | '));
  } finally { await p.cerrar(); }
  const q = await abrirPantalla({ baseApi: servidor.base, token: tokenPortal, ancho: 375 });
  try { await esperar(() => q.q('#portal-inbody .cc'), { mensaje: 'portal con InBody' }); assert.equal(q.q('#portal-demo-banner'), null); assert.equal(q.qa('[data-portal-view]').filter(a => a.hidden).length, 0); assert.equal(q.errores.length, 0, q.errores.join(' | ')); } finally { await q.cerrar(); }
});

test('PP7) al eliminarlo se borra todo, también su acceso, y el correo queda libre', async () => {
  const r = await api.delete(`/api/clients/${prueba.id}`); assert.equal(r.estado, 200, JSON.stringify(r.datos));
  for (const tabla of ['sessions', 'inbody_assessments', 'routine_assignments', 'client_weight_logs']) assert.equal((await db`SELECT count(*)::int AS n FROM ${db(tabla)} WHERE client_id = ${prueba.id}`)[0].n, 0, tabla);
  assert.equal((await db`SELECT count(*)::int AS n FROM users WHERE email = 'perfil@prueba.test'`)[0].n, 0); assert.equal((await portal.get('/api/portal/summary')).estado, 401);
  const otra = await crear({ fullName: 'Repetida', test: true }); await darAcceso(otra.id, 'perfil@prueba.test');
});
