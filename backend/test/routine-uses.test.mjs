// Usos de una rutina (v392): un uso es tocar «Iniciar», sea desde el enlace o desde el portal.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import postgres from 'postgres';
import { CREDENCIALES, SETUP_TOKEN, cliente, levantar } from './harness.mjs';

let server; let api; let db; let ownerId; let n = 0;
const hoy = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Panama' }).format(new Date());
const EJERCICIOS = [{ name: 'Sentadilla secreta', sets: 2, reps: '10' }, { name: 'Remo secreto', sets: 2, reps: '10' }];

async function escenario({ servicio = 'rutinas', uses, ...extra } = {}) {
  n += 1;
  const [plan] = await db`INSERT INTO service_plans (owner_id, name, billing_model, price, service_type, routines_per_month, active) VALUES (${ownerId}, ${`Usos ${n}`}, 'monthly', 0, ${servicio}, ${servicio === 'rutinas' ? 8 : null}, true) RETURNING id`;
  const c = await api.post('/api/clients', { fullName: `Cliente usos ${n}`, email: `usos-${n}@prueba.test`, cutoffDay: 1, planId: plan.id }); assert.equal(c.estado, 201, JSON.stringify(c.datos));
  const clientId = c.datos.id;
  const r = await api.post('/api/routines', { title: `Rutina usos ${n}`, description: 'Calentamiento reservado', sessionsPerWeek: 2, clientId, exercises: EJERCICIOS, ...extra }); assert.equal(r.estado, 201, JSON.stringify(r.datos));
  const enlace = await api.post(`/api/routines/${r.datos.id}/share-links`, { clientId, hours: 48, uses, confirmRepeat: true }); assert.equal(enlace.estado, 201, JSON.stringify(enlace.datos));
  const token = String(enlace.datos.url).split('#rutina=')[1];
  const acceso = String((await api.post(`/api/clients/${clientId}/access-link`, {})).datos.url).split('acceso=')[1];
  const portal = cliente(server.base); portal.usarToken((await api.post(`/api/auth/access-link/${acceso}`, { password: 'clave-del-portal-larga' })).datos.token);
  const publico = cliente(server.base); const ruta = `/api/public/routine/${token}`;
  return { clientId, routineId: r.datos.id, enlace: enlace.datos, portal,
    ver: async () => (await publico.get(ruta)).datos, iniciar: () => publico.post(`${ruta}/start`, {}), terminar: (body = {}) => publico.post(`${ruta}/complete`, body),
    iniciarPortal: () => portal.post('/api/portal/routine-activity', { routineId: r.datos.id, completedOn: hoy(), kind: 'started' }),
    enPortal: async () => (await portal.get('/api/portal/summary')).datos.routines[0],
    envio: async () => (await api.get(`/api/clients/${clientId}/routine-deliveries`)).datos[0] };
}
const ayer = clientId => db`UPDATE routine_timer_sessions SET completed_on = completed_on - 1, started_at = started_at - interval '1 day' WHERE client_id = ${clientId}`;

before(async () => {
  server = await levantar(); api = cliente(server.base); db = postgres(server.databaseUrl, { onnotice: () => {} });
  api.usarToken((await api.post('/api/auth/setup', CREDENCIALES, { 'x-setup-token': SETUP_TOKEN })).datos.token);
  ownerId = (await db`SELECT id FROM users WHERE email = ${CREDENCIALES.email}`)[0].id;
}, { timeout: 90_000 });
after(async () => { await db?.end({ timeout: 1 }).catch(() => {}); await server?.parar(); });

test('U1) sale con un uso y los ejercicios no viajan hasta iniciar, ni por el enlace ni por el portal', async () => {
  const e = await escenario();
  assert.equal(e.enlace.usesLeft, 1);
  const antes = await e.ver(); const portal = await e.enPortal();
  assert.doesNotMatch(JSON.stringify([antes, portal]), /secret[ao]/);
  assert.deepEqual([antes.uses.max, antes.uses.left, antes.exerciseCount, portal.uses.left, portal.exercise_count], [1, 1, 2, 1, 2]);
  assert.equal((await e.iniciar()).estado, 201);
  assert.match(JSON.stringify(await e.ver()), /Sentadilla secreta/); assert.match(JSON.stringify((await e.enPortal()).exercises), /Sentadilla secreta/, 'la misma ejecución se ve en el portal');
});

test('U2) recargar o pasar del enlace al portal el mismo día continúa: no gasta otro uso; al terminar queda bloqueada', async () => {
  const e = await escenario();
  await e.iniciar(); await e.iniciar(); assert.equal((await e.iniciarPortal()).estado, 201);
  assert.equal((await e.ver()).uses.used, 1);
  assert.equal((await e.terminar({ completionPercent: 100, durationSeconds: 60 })).estado, 200);
  const fin = await e.ver(); assert.equal(fin.completedToday, true); assert.equal(fin.uses.left, 0); assert.equal(fin.routine.description, null);
  assert.equal((await e.iniciar()).estado, 409); assert.equal((await e.iniciarPortal()).estado, 409); assert.equal((await e.terminar()).estado, 409);
  const [{ total }] = await db`SELECT count(*)::int AS total FROM routine_completions WHERE client_id = ${e.clientId}`; assert.equal(total, 1);
});

test('U3) enlace y portal a la vez gastan un solo uso', async () => {
  const e = await escenario({ maxUses: 3 });
  const r = await Promise.all([e.iniciar(), e.iniciarPortal(), e.iniciar(), e.iniciarPortal()]);
  assert.ok(r.every(x => x.estado === 201), JSON.stringify(r)); assert.equal((await e.ver()).uses.used, 1);
});

test('U4) iniciada y sin completar: al otro día puede confirmarla, no verla; queda en su día y no gasta otro uso', async () => {
  const e = await escenario(); await e.iniciar(); await ayer(e.clientId);
  const vista = await e.ver();
  assert.deepEqual([vista.uses.left, vista.uses.active, Boolean(vista.uses.pending)], [0, null, true]); assert.doesNotMatch(JSON.stringify(vista), /secret[ao]|reservado/);
  assert.equal((await e.iniciar()).estado, 409);
  const aviso = () => api.get('/api/notifications').then(r => r.datos.filter(x => x.type === 'routine_unfinished' && x.clientId === e.clientId).length);
  assert.equal(await aviso(), 1, 'Eileen se entera'); assert.ok((await e.envio()).uses.pending);
  assert.equal((await e.portal.post('/api/portal/routine-finish-pending', { routineId: e.routineId })).estado, 200);
  const [hecha] = await db`SELECT completed_on::text AS dia, completion_percent, duration_seconds FROM routine_completions WHERE client_id = ${e.clientId}`;
  assert.ok(hecha.dia < hoy()); assert.equal(hecha.completion_percent, 100); assert.equal(hecha.duration_seconds, null, 'no se inventa el tiempo');
  assert.equal(await aviso(), 0); assert.equal((await e.ver()).uses.pending, null); assert.equal((await e.terminar({ finishPending: true })).estado, 409);
});

test('U5) también se confirma desde el enlace, y Eileen puede darla por hecha', async () => {
  const a = await escenario(); await a.iniciar(); await ayer(a.clientId);
  assert.equal((await a.terminar({ finishPending: true })).estado, 200); assert.equal((await a.ver()).uses.pending, null);
  const b = await escenario(); await b.iniciar(); await ayer(b.clientId);
  assert.equal((await api.post('/api/routines/complete-pending', { timerSessionId: (await b.envio()).uses.pending.id })).estado, 200);
  assert.equal((await b.envio()).uses.pending, null);
});

test('U6) Eileen cambia los usos: dar otro, quitar los que quedan, sin límite, y solo en lo suyo', async () => {
  const e = await escenario(); const id = (await e.envio()).current_assignment_id; const cambiar = left => api.patch(`/api/routine-assignments/${id}/uses`, { left });
  assert.equal((await cambiar(0)).estado, 409, 'sin usar todavía: para eso está Quitar');
  await e.iniciar(); await e.terminar(); assert.equal((await cambiar(1)).datos.left, 1);
  assert.equal((await e.iniciar()).estado, 201, 'plan de rutinas: puede repetir hoy'); await e.terminar(); assert.equal((await e.iniciar()).estado, 409);
  assert.equal((await cambiar(null)).datos.max, null); assert.match(JSON.stringify(await e.ver()), /secret[ao]/, 'sin límite se ve como antes');
  assert.equal((await e.portal.patch(`/api/routine-assignments/${id}/uses`, { left: 9 })).estado, 403);
  assert.equal((await cambiar(100)).estado, 400);
});

test('U7) quien no es de rutinas la hace una vez por día: el segundo uso queda para otro día', async () => {
  const e = await escenario({ servicio: 'presencial', maxUses: 2 });
  await e.iniciar(); await e.terminar(); const r = await e.iniciar();
  assert.equal(r.estado, 409); assert.match(r.datos.error, /otro día/);
  assert.equal((await e.terminar()).estado, 200, 'repetir la confirmación del día no falla ni gasta'); assert.equal((await e.ver()).uses.used, 1);
  await ayer(e.clientId); await db`UPDATE routine_completions SET completed_on = completed_on - 1 WHERE client_id = ${e.clientId}`;
  assert.equal((await e.iniciar()).estado, 201); assert.equal((await e.ver()).uses.left, 0);
});

test('U8) confirmar sin haber iniciado (página vieja abierta) gasta el uso; lo asignado antes de esta versión sigue sin límite', async () => {
  const e = await escenario(); assert.equal((await e.terminar()).estado, 200); assert.equal((await e.ver()).uses.left, 0);
  const vieja = await escenario(); await db`UPDATE routine_assignments SET max_uses = NULL WHERE client_id = ${vieja.clientId}`;
  assert.match(JSON.stringify(await vieja.ver()), /secret[ao]/); for (let i = 0; i < 3; i += 1) { assert.equal((await vieja.iniciar()).estado, 201); assert.equal((await vieja.terminar()).estado, 200); }
  assert.equal((await vieja.ver()).uses.used, 3);
});

test('U9) reenviar el enlace da los usos elegidos desde ese envío; sin elegir, respeta los que tenía', async () => {
  const e = await escenario(); await e.iniciar(); await e.terminar();
  const enviar = extra => api.post(`/api/routines/${e.routineId}/share-links`, { clientId: e.clientId, hours: 48, confirmRepeat: true, ...extra }).then(r => r.datos.usesLeft);
  assert.equal(await enviar({}), 0); assert.equal(await enviar({ uses: 2 }), 2); assert.equal(await enviar({ uses: null }), null);
});

test('U10) cambiar los ejercicios conserva los usos que quedaban, y al menos uno', async () => {
  const cambiar = e => api.patch(`/api/routines/${e.routineId}`, { title: 'Nueva', sessionsPerWeek: 2, exercises: [...EJERCICIOS, { name: 'Plancha' }], confirmVersion: true });
  const a = await escenario({ maxUses: 3 }); await a.iniciar(); await a.terminar(); assert.equal((await cambiar(a)).estado, 200); assert.equal((await a.enPortal()).uses.left, 2);
  const b = await escenario(); await b.iniciar(); await b.terminar(); assert.equal((await cambiar(b)).estado, 200); assert.equal((await b.enPortal()).uses.left, 1);
});

test('U11) quien empieza antes de medianoche termina su entrenamiento al cambiar el día', async () => {
  const e = await escenario(); await e.iniciarPortal();
  await db`UPDATE routine_timer_sessions SET completed_on = completed_on - 1, started_at = now() - interval '30 minutes' WHERE client_id = ${e.clientId}`;
  assert.ok((await e.ver()).uses.active); assert.equal((await e.iniciarPortal()).estado, 201);
  const fin = await e.portal.post('/api/portal/routine-exercise-completions', { routineId: e.routineId, completedOn: hoy(), completeAll: true, completed: true, elapsedSeconds: 1800 });
  assert.equal(fin.estado, 201, JSON.stringify(fin.datos)); assert.equal((await e.ver()).uses.used, 1);
  const [fila] = await db`SELECT completed_on::text AS dia FROM routine_completions WHERE client_id = ${e.clientId}`; assert.ok(fila.dia < hoy());
});

test('U12) el aviso de inicio dice el uso, y el video de un ejercicio no se abre sin iniciar', async () => {
  const e = await escenario({ maxUses: 2 });
  const token = String(e.enlace.url).split('#rutina=')[1];
  assert.equal((await cliente(server.base).get(`/api/public/routine/${token}/exercises/00000000-0000-4000-8000-000000000000/video-urls`)).estado, 409);
  await e.iniciar(); const [aviso] = await db`SELECT body FROM routine_activity_notifications WHERE client_id = ${e.clientId} AND kind = 'started'`;
  assert.match(aviso.body, /Uso 1 de 2/);
});

for (const servicio of ['rutinas', 'presencial']) test(`U13) enlace anterior y portal con la versión nueva (${servicio}): un entrenamiento, un uso, y terminar en cualquiera lo cierra`, async () => {
  for (const [empieza, termina] of [['enlace', 'portal'], ['portal', 'enlace']]) {
    const e = await escenario({ servicio, maxUses: 2 });
    assert.equal((await api.patch(`/api/routines/${e.routineId}`, { title: 'Nueva', sessionsPerWeek: 2, exercises: [...EJERCICIOS, { name: 'Plancha' }], confirmVersion: true })).estado, 200);
    const vigente = (await e.enPortal()).id; assert.notEqual(vigente, e.routineId);
    const enPortal = () => e.portal.post('/api/portal/routine-activity', { routineId: vigente, completedOn: hoy(), kind: 'started' });
    for (const paso of empieza === 'enlace' ? [e.iniciar, enPortal, e.iniciar] : [enPortal, e.iniciar, enPortal]) assert.equal((await paso()).estado, 201);
    assert.deepEqual([(await e.ver()).uses.used, (await e.enPortal()).uses.used], [1, 1]);
    const fin = termina === 'enlace' ? await e.terminar() : await e.portal.post('/api/portal/routine-exercise-completions', { routineId: vigente, completedOn: hoy(), completeAll: true, completed: true, elapsedSeconds: 60 });
    assert.ok(fin.estado < 300, JSON.stringify(fin.datos));
    const { uses } = await e.ver(); assert.deepEqual([uses.used, uses.left, uses.active, uses.pending, uses.completedToday], [1, 1, null, null, true]);
    const avisos = await db`SELECT kind FROM routine_activity_notifications WHERE client_id = ${e.clientId} AND kind = 'started'`; assert.equal(avisos.length, 1, 'un solo aviso de inicio');
  }
});
