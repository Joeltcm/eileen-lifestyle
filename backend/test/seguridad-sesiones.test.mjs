// Cambiar la contraseña cierra las demás sesiones, en TODAS las rutas; y ningún texto guardado se ejecuta como código en las pantallas.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import postgres from 'postgres';
import { CREDENCIALES, SETUP_TOKEN, cliente, levantar } from './harness.mjs';
import { abrirPantalla, esperar } from './ui-harness.mjs';

let server; let api; let db; let clave = CREDENCIALES.password; let ownerId;
const con = token => { const c = cliente(server.base); c.usarToken(token); return c; };
const entrar = async (email, password) => (await cliente(server.base).post('/api/auth/login', { email, password })).datos.token;
const vive = async (token, ruta = '/api/me') => (await con(token).get(ruta)).estado;
const ok = (r, estado = 201) => { assert.equal(r.estado, estado, JSON.stringify(r.datos)); return r.datos; };
before(async () => {
  server = await levantar(); api = cliente(server.base); db = postgres(server.databaseUrl, { onnotice: () => {} });
  api.usarToken((await api.post('/api/auth/setup', CREDENCIALES, { 'x-setup-token': SETUP_TOKEN })).datos.token); ownerId = (await db`SELECT id FROM users LIMIT 1`)[0].id;
}, { timeout: 90_000 });
after(async () => { await db?.end({ timeout: 1 }).catch(() => {}); await server?.parar(); });

test('S1) cambiar la contraseña cierra los otros aparatos en todas las rutas y deja dentro a quien la cambió', async () => {
  const otro = await entrar(CREDENCIALES.email, clave); const este = await entrar(CREDENCIALES.email, clave);
  const rutas = ['/api/me', '/api/clients', '/api/birthdays', '/api/quotes', '/api/integrations/google-calendar/status'];
  for (const ruta of rutas) assert.equal(await vive(otro, ruta), 200, ruta);
  assert.equal((await con(este).post('/api/auth/change-password', { currentPassword: 'no-es-esta', newPassword: 'otra-clave-larga-1' })).estado, 403); assert.equal(await vive(este), 200, 'equivocarse no cierra nada');
  const nuevo = ok(await con(este).post('/api/auth/change-password', { currentPassword: clave, newPassword: 'otra-clave-larga-1' }), 200).token; clave = 'otra-clave-larga-1';
  for (const ruta of rutas) { assert.equal(await vive(otro, ruta), 401, ruta); assert.equal(await vive(nuevo, ruta), 200, ruta); }
  assert.match((await con(otro).get('/api/me')).datos.error, /contraseña/); const renovado = (await con(nuevo).get('/api/me')).datos; assert.equal(await vive(renovado.token), 200); assert.equal(renovado.user.session_version, undefined);
  api.usarToken(nuevo);
});

test('S2) una sesión anterior a la v396 sigue valiendo hasta el primer cambio; una cuenta desactivada o un token de otro uso no entran', async () => {
  const jwt = createRequire(import.meta.url)('fast-jwt'); const { payload } = jwt.createDecoder({ complete: true })(await entrar(CREDENCIALES.email, clave));
  const secreto = server.jwtSecret || 'secreto-de-pruebas-con-mas-de-treinta-y-dos-caracteres'; const firmar = jwt.createSigner({ key: secreto });
  const { sv, iat, exp, ...viejo } = payload; assert.equal(sv, 1);
  await db`UPDATE users SET session_version = 0 WHERE id = ${ownerId}`; assert.equal(await vive(firmar(viejo)), 200, 'sin versión equivale a 0');
  assert.equal(await vive(firmar({ sub: ownerId, purpose: 'google_calendar_oauth' }), '/api/clients'), 401);
  await db`UPDATE users SET active = false WHERE id = ${ownerId}`; for (const ruta of ['/api/quotes', '/api/birthdays', '/api/clients']) assert.equal(await vive(firmar(viejo), ruta), 401, ruta);
  await db`UPDATE users SET active = true, session_version = 1 WHERE id = ${ownerId}`; assert.equal(await vive(firmar(viejo)), 401);
});

test('S3) el portal: enlace de acceso nuevo o contraseña puesta por Eileen cierran las sesiones anteriores del cliente, no las de otros', async () => {
  const alta = async email => { const id = ok(await api.post('/api/clients', { fullName: 'Portal Prueba', email, cutoffDay: 1, confirmDuplicate: true })).id; return id; };
  const porEnlace = async id => { const t = String(ok(await api.post(`/api/clients/${id}/access-link`, {})).url).split('acceso=')[1]; return ok(await cliente(server.base).post(`/api/auth/access-link/${t}`, { password: 'clave-del-portal-1' }), 200).token; };
  const a = await alta('uno@prueba.test'); const b = await alta('dos@prueba.test'); const deB = await porEnlace(b);
  const primera = await porEnlace(a); const segunda = await porEnlace(a); assert.equal(await vive(primera, '/api/portal/summary'), 401); assert.equal(await vive(segunda, '/api/portal/summary'), 200);
  ok(await api.post(`/api/clients/${a}/portal-access`, { email: 'uno@prueba.test', password: 'clave-del-portal-2' })); assert.equal(await vive(segunda), 401); assert.equal(await vive(deB), 200);
});

test('S4) en pantalla: el otro aparato vuelve a la entrada con el motivo; al cambiarla, este sigue dentro', async () => {
  const este = await entrar(CREDENCIALES.email, clave); const otro = await entrar(CREDENCIALES.email, clave);
  const p = await abrirPantalla({ baseApi: server.base, token: este, hash: '#dashboard', ancho: 375 }); const o = await abrirPantalla({ baseApi: server.base, token: otro, hash: '#dashboard', ancho: 375 });
  try {
    for (const x of [p, o]) await esperar(() => !x.q('#app-shell').hidden, { mensaje: 'dentro' });
    p.evaluar('accountChangePassword()'); const f = p.q('#change-password-form'); const enviar = () => f.dispatchEvent(new p.window.Event('submit', { bubbles: true, cancelable: true }));
    f.elements.currentPassword.value = 'mala'; f.elements.newPassword.value = f.elements.confirmPassword.value = 'tercera-clave-larga'; enviar();
    await esperar(() => /actual incorrecta/.test(p.q('#change-password-error').textContent), { mensaje: 'error' }); assert.equal(p.q('#app-shell').hidden, false);
    f.elements.currentPassword.value = clave; enviar(); await esperar(() => !p.q('#modal').open, { mensaje: 'cambiada' }); clave = 'tercera-clave-larga';
    await p.evaluar("api('/api/clients')"); assert.equal(p.q('#app-shell').hidden, false); assert.equal(await vive(p.window.localStorage.getItem('eileen-lifestyle-session')), 200);
    await o.evaluar("api('/api/clients').catch(() => {})"); assert.equal(o.q('#auth-screen').hidden, false); assert.equal(o.q('#app-shell').hidden, true); assert.match(o.q('#login-error').textContent, /contraseña/); assert.equal(o.window.localStorage.getItem('eileen-lifestyle-session'), null);
    api.usarToken(await entrar(CREDENCIALES.email, clave));
  } finally { await p.cerrar(); await o.cerrar(); }
});

test('S5) código escrito en nombres, notas y ejercicios se ve como texto en las pantallas de Eileen, el portal y el enlace', async () => {
  const X = '<img/class="inyectado"/src="x">'; const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Panama' }).format(new Date());
  const id = ok(await api.post('/api/clients', { fullName: `${X} Prueba`, email: 'x@prueba.test', goal: X, cutoffDay: 1 })).id;
  ok(await api.post('/api/plans', { name: X, description: X, billingModel: 'monthly', price: 10, sessionsIncluded: 4 }));
  const ej = [{ name: X, sets: 2, reps: X.slice(0, 20), weight: '5', block: 1, rounds: 2 }, { name: X, sets: 3, reps: '10' }];
  const r = ok(await api.post('/api/routines', { title: X, description: X, sessionsPerWeek: 2, clientId: id, exercises: ej, maxUses: 3 })).id;
  ok(await api.post(`/api/clients/${id}/travel`, { startsOn: hoy, endsOn: null, destination: X, note: X }));
  ok(await api.post('/api/sessions', { clientId: id, startsAt: new Date(`${hoy}T23:30:00-05:00`).toISOString(), durationMinutes: 30, mode: 'Presencial', notes: X }));
  ok(await api.post('/api/billing/invoices', { payerClientId: id, kind: 'manual', cycleStart: hoy, cycleEnd: hoy.slice(0, 5) + '12-31', issuedOn: hoy, lines: [{ beneficiaryClientId: id, unitAmount: 10, description: X }] }));
  const t = String(ok(await api.post(`/api/routines/${r}/share-links`, { clientId: id, hours: 48, confirmRepeat: true })).url).split('#rutina=')[1];
  const acceso = String(ok(await api.post(`/api/clients/${id}/access-link`, {})).url).split('acceso=')[1]; const portal = ok(await cliente(server.base).post(`/api/auth/access-link/${acceso}`, { password: 'clave-del-portal-1' }), 200).token;
  ok(await con(portal).post('/api/portal/routine-activity', { routineId: r, completedOn: hoy, kind: 'started' })); ok(await con(portal).post('/api/portal/routine-exercise-completions', { routineId: r, completedOn: hoy, completed: true, completeAll: true, elapsedSeconds: 60 }));
  ok(await con(portal).post('/api/portal/routine-feedback', { routineId: r, completedOn: hoy, runNumber: 1, feedback: X }), 200);
  const revisar = async (token, vistas, extra) => {
    const p = await abrirPantalla({ baseApi: server.base, token, hash: vistas[0], ancho: 375 }); let visto = 0;
    const mirar = donde => { assert.equal(p.qa('.inyectado').length, 0, donde); visto += p.document.body.textContent.split('<img/class').length - 1; };
    try { for (const v of vistas) { p.window.location.hash = v; await p.quieta(500); mirar(v); } if (extra) await extra(p, mirar); assert.ok(visto > 0, 'el texto sí se muestra'); assert.deepEqual(p.errores, []); } finally { await p.cerrar(); }
  };
  await revisar(await entrar(CREDENCIALES.email, clave), ['#dashboard', '#clients', '#calendar', '#attendance', '#routines', '#billing', '#quotes'], async (p, mirar) => {
    p.window.location.hash = '#calendar'; for (const modo of p.qa('[data-calendar-mode],[data-calendar-view]')) { p.clic(modo); await p.quieta(300); mirar(`agenda ${modo.textContent}`); }
    p.window.location.hash = '#clients'; await p.quieta(400); p.clic(p.q(`#clients [data-client="${id}"]`)); await esperar(() => p.q('#modal').open, { mensaje: 'expediente' }); await p.quieta(1200); mirar('expediente');
  });
  await revisar(portal, ['#portal-dashboard', '#portal-routines', '#portal-calendar', '#portal-billing']); await revisar(null, [`#rutina=${t}`]);
});
