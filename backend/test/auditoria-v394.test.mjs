// Regresiones de la auditoría de la v394: cobros repetidos o sin aplicar, clases con rutina hecha entre portal y enlace, tiempo y comentarios, tope de la reserva y redondeo.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { CREDENCIALES, SETUP_TOKEN, cliente, levantar } from './harness.mjs';
import { abrirPantalla, esperar } from './ui-harness.mjs';

let server; let api; let db; let token; let ownerId; let gen; let dbModulo; let n = 0;
const dia = (d = 0) => new Date(Date.now() - 5 * 3600_000 + d * 86400_000).toISOString().slice(0, 10);
const ok = (r, estado = 201) => { assert.equal(r.estado, estado, JSON.stringify(r.datos)); return r.datos; };
const texto = (p, s) => (p.q(s)?.textContent || '').replace(/\s+/g, ' ').trim();
const conPantalla = async (opciones, hacer) => { const p = await abrirPantalla({ baseApi: server.base, ancho: 375, ...opciones }); try { await hacer(p); assert.deepEqual(p.errores, []); } finally { await p.cerrar(); } };

before(async () => {
  server = await levantar(); process.env.DATABASE_URL = server.databaseUrl; process.env.JWT_SECRET = 'secreto-de-pruebas-con-mas-de-treinta-y-dos-caracteres'; process.env.SETUP_TOKEN = SETUP_TOKEN;
  api = cliente(server.base); db = postgres(server.databaseUrl, { onnotice: () => {} });
  token = (await api.post('/api/auth/setup', CREDENCIALES, { 'x-setup-token': SETUP_TOKEN })).datos.token; api.usarToken(token);
  ownerId = (await db`SELECT id FROM users LIMIT 1`)[0].id;
  gen = await import('../dist/billing-generator.js'); dbModulo = await import('../dist/db.js');
}, { timeout: 90_000 });
after(async () => { await db?.end({ timeout: 1 }).catch(() => {}); await dbModulo?.sql.end({ timeout: 1 }).catch(() => {}); await server?.parar(); });

const persona = async (nombre, extra = {}) => ok(await api.post('/api/clients', { fullName: `${nombre} ${n += 1}`, email: `aud-${n}@prueba.test`, cutoffDay: 1, ...extra })).id;
const factura = async (id, monto) => ok(await api.post('/api/billing/invoices', { payerClientId: id, kind: 'manual', cycleStart: dia(), cycleEnd: dia(30), issuedOn: dia(), lines: [{ beneficiaryClientId: id, unitAmount: monto, description: 'Prueba' }] }));
const pagos = id => db`SELECT id, amount::float AS amount FROM billing_payments WHERE payer_client_id = ${id}`;

// ── 1. Cobros repetidos ─────────────────────────────────────────────────────
test('P1) la misma operación enviada dos veces guarda UN cobro y devuelve el original; otra operación igual es otro abono', async () => {
  const id = await persona('Abono'); const f = await factura(id, 200);
  const cuerpo = { operationId: randomUUID(), payerClientId: id, amount: 100, method: 'Yappy', paidOn: dia(), reference: 'Y-1', applications: [{ invoiceId: f.id, amount: 100 }] };
  const dos = await Promise.all([api.post('/api/billing/payments', cuerpo), api.post('/api/billing/payments', cuerpo)]);
  assert.ok(dos.every(r => r.estado < 300), JSON.stringify(dos)); assert.equal(dos[0].datos.id, dos[1].datos.id);
  const tarde = await api.post('/api/billing/payments', cuerpo);   // la respuesta se perdió y se reintenta
  assert.deepEqual([tarde.estado, tarde.datos.id, tarde.datos.amount, tarde.datos.available], [200, dos[0].datos.id, 100, 0]);
  assert.equal((await pagos(id)).length, 1);
  assert.equal(ok(await api.get(`/api/billing/invoices/${f.id}`), 200).balance, 100);
  ok(await api.post('/api/billing/payments', { ...cuerpo, operationId: randomUUID() })); assert.equal((await pagos(id)).length, 2, 'dos abonos legítimos iguales');
});

test('P2) la misma operación con datos distintos se rechaza; si la primera falló, se puede corregir y reenviar', async () => {
  const id = await persona('Cambia'); const f = await factura(id, 50); const operationId = randomUUID();
  const base = { operationId, payerClientId: id, amount: 80, method: 'Efectivo', paidOn: dia() };
  assert.equal((await api.post('/api/billing/payments', { ...base, applications: [{ invoiceId: f.id, amount: 80 }] })).estado, 409, 'supera el saldo');
  assert.equal((await pagos(id)).length, 0);
  ok(await api.post('/api/billing/payments', { ...base, applications: [{ invoiceId: f.id, amount: 50 }] }));
  const otro = await api.post('/api/billing/payments', { ...base, amount: 90, applications: [{ invoiceId: f.id, amount: 50 }] });
  assert.equal(otro.estado, 409); assert.match(otro.datos.error, /otros datos/); assert.equal((await pagos(id)).length, 1);
});

// ── 2. Cobrar mientras cargan las facturas ──────────────────────────────────
const abrirCobro = async (p, preset) => { await esperar(() => p.evaluar('data.clients?.length > 0'), { mensaje: 'datos' }); p.evaluar(`newBillingPaymentDialog(${JSON.stringify(preset)})`); };
const boton = p => p.q('#new-payment-form > .wide-button');
const enviar = p => p.q('#new-payment-form').dispatchEvent(new p.window.Event('submit', { bubbles: true, cancelable: true }));
const retener = (p, decide) => { const real = p.window.fetch; p.window.fetch = async (url, o) => { if (/status=abierta/.test(String(url))) { const r = await decide(String(url)); if (r) return r; } return real(url, o); }; };

test('P3) no se puede registrar mientras cargan las facturas; al cargar, el cobro queda aplicado a su factura', async () => {
  const id = await persona('Lenta'); const f = await factura(id, 200);
  await conPantalla({ token, hash: '#billing' }, async p => {
    let soltar; const espera = new Promise(r => { soltar = r; }); retener(p, () => espera);
    await abrirCobro(p, { payerId: id, amount: 200, invoiceId: f.id });
    assert.equal(boton(p).disabled, true); enviar(p); await new Promise(r => setTimeout(r, 150)); assert.equal((await pagos(id)).length, 0);
    soltar(); await esperar(() => !boton(p).disabled, { mensaje: 'botón habilitado' });
    enviar(p); await esperar(async () => (await pagos(id)).length === 1, { mensaje: 'cobro' });
    assert.equal(ok(await api.get(`/api/billing/invoices/${f.id}`), 200).balance, 0);
  });
});

test('P4) si falla la carga no se registra y se puede reintentar; la respuesta de un pagador anterior se descarta', async () => {
  const a = await persona('Anterior'); const b = await persona('Vigente'); const fa = await factura(a, 70); const fb = await factura(b, 90);
  await conPantalla({ token, hash: '#billing' }, async p => {
    let falla = true; let soltarA; const esperaA = new Promise(r => { soltarA = r; });
    retener(p, async url => { if (falla) throw new TypeError('sin red'); if (url.includes(a)) await esperaA; return null; });
    await abrirCobro(p, { payerId: b, amount: 90, invoiceId: fb.id });
    await esperar(() => p.q('[data-alloc-retry]'), { mensaje: 'reintentar' }); assert.equal(boton(p).disabled, true);
    falla = false; p.clic(p.q('[data-alloc-retry]')); await esperar(() => !boton(p).disabled, { mensaje: 'reintento' });
    const elegir = id => { const s = p.q('#new-payment-form [name=payerClientId]'); s.value = id; s.dispatchEvent(new p.window.Event('change', { bubbles: true })); };
    elegir(a); elegir(b); await esperar(() => p.q(`#new-payment-allocator [data-invoice="${fb.id}"]`), { mensaje: 'facturas de B' });
    soltarA(); await new Promise(r => setTimeout(r, 300));
    assert.ok(p.q(`#new-payment-allocator [data-invoice="${fb.id}"]`)); assert.equal(p.q(`#new-payment-allocator [data-invoice="${fa.id}"]`), null); assert.equal(boton(p).disabled, false);
  });
});

test('P5) dejar sin aplicar la factura que se está cobrando pide confirmación; tras perder la respuesta, el reintento no duplica', async () => {
  const id = await persona('Favor'); const f = await factura(id, 60);
  await conPantalla({ token, hash: '#billing' }, async p => {
    await abrirCobro(p, { payerId: id, amount: 60, invoiceId: f.id }); await esperar(() => !boton(p).disabled, { mensaje: 'carga' });
    const importe = p.q('#new-payment-allocator input'); importe.value = '0'; enviar(p);
    await esperar(() => p.q('[data-pregunta-no]'), { mensaje: 'pregunta' }); p.clic(p.q('[data-pregunta-no]')); await new Promise(r => setTimeout(r, 100));
    assert.equal((await pagos(id)).length, 0); assert.equal(boton(p).disabled, false);
    importe.value = '60'; const real = p.window.fetch; let perder = true;
    p.window.fetch = async (url, o) => { const r = await real(url, o); if (perder && o?.method === 'POST' && /billing\/payments$/.test(String(url))) { perder = false; throw new TypeError('se cortó'); } return r; };
    enviar(p); await esperar(() => /no se duplicará/.test(p.q('#toast')?.textContent || p.window.document.body.textContent), { mensaje: 'aviso' });
    enviar(p); await esperar(() => !p.q('#new-payment-form') || !p.q('#modal').open, { mensaje: 'cerrado' });
    assert.equal((await pagos(id)).length, 1); assert.equal(ok(await api.get(`/api/billing/invoices/${f.id}`), 200).balance, 0);
  });
});

// ── 3. Clase con rutina: portal y enlace en cualquier orden ─────────────────
const EJ = [{ name: 'Remo', sets: 2, reps: '10' }, { name: 'Plancha', sets: 2, reps: '10' }];
async function conClase({ oferta = null, viaje = false, credito = false, clase = true } = {}) {
  const id = await persona('Rutina', credito ? { paymentMode: 'no_anticipado', creditSessionPrice: 25 } : {});
  const r = ok(await api.post('/api/routines', { title: `Rutina ${n}`, sessionsPerWeek: 2, clientId: id, exercises: EJ, maxUses: 5 }));
  if (viaje) ok(await api.post(`/api/clients/${id}/travel`, { startsOn: dia(), endsOn: null }));
  const sesion = clase ? ok(await api.post('/api/sessions', { clientId: id, startsAt: new Date(`${dia()}T23:30:00-05:00`).toISOString(), durationMinutes: 30, mode: 'Presencial' })).id : null;
  if (oferta) ok(await api.post(`/api/sessions/${sesion}/routine-offer`, { routineId: r.id, origin: oferta }));
  const enlace = ok(await api.post(`/api/routines/${r.id}/share-links`, { clientId: id, hours: 48, confirmRepeat: true })); const t = String(enlace.url).split('#rutina=')[1];
  const portal = cliente(server.base); const acceso = String((await api.post(`/api/clients/${id}/access-link`, {})).datos.url).split('acceso=')[1];
  portal.usarToken((await api.post(`/api/auth/access-link/${acceso}`, { password: 'clave-del-portal-larga' })).datos.token);
  const publico = cliente(server.base); let actual = r.id;
  const marcar = extra => portal.post('/api/portal/routine-exercise-completions', { routineId: actual, completedOn: dia(), completed: true, ...extra });
  return { id, r, sesion, t, portal, usar: x => { actual = x; },
    inicia: { enlace: () => publico.post(`/api/public/routine/${t}/start`, {}), portal: () => portal.post('/api/portal/routine-activity', { routineId: actual, completedOn: dia(), kind: 'started' }) },
    unEjercicio: (elapsedSeconds = 10) => marcar({ exerciseIndex: 0, elapsedSeconds }), marcar,
    termina: { enlace: (...tiempo) => publico.post(`/api/public/routine/${t}/complete`, { durationSeconds: tiempo.length ? tiempo[0] : 60 }), portal: (elapsedSeconds = 60) => marcar({ completeAll: true, elapsedSeconds }) },
    completada: async () => (await db`SELECT completion_percent AS pct, elapsed_seconds AS elapsed, duration_seconds AS duration, feeling, difficulty, feedback FROM routine_completions WHERE client_id = ${id}`)[0],
    clase: async () => (await db`SELECT s.status, s.completion_percent AS pct, s.credit_charge AS cobro, (SELECT o.status FROM session_routine_offers o WHERE o.session_id = s.id) AS oferta FROM sessions s WHERE s.id = ${sesion}`)[0],
    cierraElDia: async () => {
      await db`UPDATE sessions SET starts_at = starts_at - interval '1 day' WHERE id = ${sesion}`; await db`UPDATE routine_completions SET completed_on = completed_on - 1 WHERE client_id = ${id}`;
      await db`UPDATE client_travel SET starts_on = starts_on - 1, created_at = created_at - interval '1 day' WHERE client_id = ${id}`;
      ok(await api.post('/api/maintenance/vencer-ofertas-rutina', {}), 200);
    } };
}
const avisos = id => db`SELECT body FROM routine_activity_notifications WHERE client_id = ${id} AND kind = 'completed'`;

for (const caso of [{ oferta: 'client' }, { oferta: 'trainer' }, { oferta: 'client', credito: true }, { viaje: true }, { viaje: true, credito: true }])
  test(`C1) ${JSON.stringify(caso)}: empezar en uno y terminar en otro cuenta como la clase, y sigue cumplida al cerrar el día`, async () => {
    for (const [a, parcial, b] of [['enlace', false, 'enlace'], ['enlace', false, 'portal'], ['portal', false, 'enlace'], ['portal', true, 'enlace'], ['enlace', true, 'portal']]) {
      const e = await conClase(caso); const paso = `${a}${parcial ? '+ejercicio' : ''}→${b}`;
      ok(await e.inicia[a]()); if (parcial) ok(await e.unEjercicio());
      const fin = await e.termina[b](); assert.ok(fin.estado < 300, `${paso} ${JSON.stringify(fin.datos)}`); assert.equal(fin.datos.sessionCompleted, true, paso);
      await e.termina[b]();   // reintento
      const esperado = ['completed', 100, false, caso.oferta ? 'completed' : null];
      assert.deepEqual(Object.values(await e.clase()), esperado, paso);
      const [aviso, otro] = await avisos(e.id); assert.match(aviso.body, /Cuenta como su clase de hoy/, paso); assert.equal(otro, undefined, 'un solo aviso');
      await e.cierraElDia(); assert.deepEqual(Object.values(await e.clase()), esperado, `${paso} tras el mantenimiento`);
    }
  });

test('C2) oferta y versión nueva: terminar por el enlace enviado antes también cierra la clase', async () => {
  const e = await conClase({ oferta: 'client' });
  ok(await api.patch(`/api/routines/${e.r.id}`, { title: 'Nueva', sessionsPerWeek: 2, exercises: [...EJ, { name: 'Zancada' }], confirmVersion: true }), 200);
  ok(await e.inicia.enlace()); ok(await e.termina.enlace(), 200); assert.deepEqual(Object.values(await e.clase()), ['completed', 100, false, 'completed']);
});

test('C3) de viaje, la rutina terminada solo en el portal cuenta como la clase; a medias o sin viaje, no', async () => {
  for (const credito of [false, true]) {
    const e = await conClase({ viaje: true, credito }); ok(await e.inicia.portal()); ok(await e.unEjercicio()); assert.equal((await e.clase()).status, 'scheduled', 'a medias');
    assert.equal(ok(await e.termina.portal()).sessionCompleted, true); assert.match((await avisos(e.id))[0].body, /Cuenta como su clase de hoy/);
    await e.cierraElDia(); assert.deepEqual(Object.values(await e.clase()), ['completed', 100, false, null]);
  }
  const normal = await conClase(); ok(await normal.inicia.enlace()); ok(await normal.termina.portal()); assert.equal((await normal.clase()).status, 'scheduled', 'sin viaje');
  const medias = await conClase({ viaje: true }); ok(await medias.inicia.portal()); ok(await medias.unEjercicio()); await medias.cierraElDia(); assert.equal((await medias.clase()).status, 'cancelled');
  // Terminada ese día, pero la clase se agendó después de terminarla: el cierre nocturno no la da por perdida.
  const antes = await conClase({ viaje: true, clase: false }); ok(await antes.inicia.portal()); ok(await antes.termina.portal());
  const s = ok(await api.post('/api/sessions', { clientId: antes.id, startsAt: new Date(`${dia()}T23:30:00-05:00`).toISOString(), durationMinutes: 30, mode: 'Presencial' })).id;
  await db`UPDATE sessions SET starts_at = starts_at - interval '1 day' WHERE id = ${s}`; await antes.cierraElDia(); assert.equal((await db`SELECT status FROM sessions WHERE id = ${s}`)[0].status, 'scheduled');
});

test('C4) dos clases el mismo día de viaje: repetir o reintentar la confirmación no cierra la segunda', async () => {
  const e = await conClase({ viaje: true }); const segunda = ok(await api.post('/api/sessions', { clientId: e.id, startsAt: new Date(`${dia()}T21:00:00-05:00`).toISOString(), durationMinutes: 30, mode: 'Presencial' })).id;
  ok(await e.inicia.enlace()); await Promise.all([e.termina.enlace(), e.termina.portal(), e.termina.enlace()]);
  assert.equal((await db`SELECT count(*)::int AS n FROM sessions WHERE client_id = ${e.id} AND status = 'completed'`)[0].n, 1); assert.ok(segunda);
});

test('C5) dos clases el mismo día de viaje: terminar dos veces a la vez en el portal, o desmarcar y volver a marcar, cierra solo una', async () => {
  const e = await conClase({ viaje: true }); ok(await api.post('/api/sessions', { clientId: e.id, startsAt: new Date(`${dia()}T21:00:00-05:00`).toISOString(), durationMinutes: 30, mode: 'Presencial' }));
  const cumplidas = async () => (await db`SELECT count(*)::int AS n FROM sessions WHERE client_id = ${e.id} AND status = 'completed'`)[0].n;
  ok(await e.inicia.enlace()); ok(await e.unEjercicio()); await Promise.all([e.termina.portal(), e.termina.portal(), e.termina.portal()]); assert.equal(await cumplidas(), 1, 'a la vez');
  ok(await e.marcar({ exerciseIndex: 0, completed: false, elapsedSeconds: 60 })); ok(await e.unEjercicio(60)); assert.equal((await e.completada()).pct, 100); assert.equal(await cumplidas(), 1, 'desmarcar y marcar');
  ok(await e.marcar({ exerciseIndex: 1, completed: false, elapsedSeconds: 60 })); await e.termina.enlace(); assert.equal(await cumplidas(), 1, 'desmarcar y terminar por enlace');
});

// ── 4. Tiempo y comentarios ─────────────────────────────────────────────────
test('T1) una marca posterior no reduce el tiempo cerrado ni pisa la corrección de Eileen; sin medición no se inventa', async () => {
  const e = await conClase({ clase: false }); ok(await e.inicia.portal()); ok(await e.termina.portal(90)); ok(await e.unEjercicio(12));
  let c = await e.completada(); assert.deepEqual([c.elapsed, c.duration], [90, 90]);
  const [{ id }] = await db`SELECT id FROM routine_completions WHERE client_id = ${e.id}`;
  ok(await api.patch(`/api/clients/${e.id}/routine-history/${id}`, { elapsedSeconds: 60 }), 200); ok(await e.termina.portal(90));
  c = await e.completada(); assert.deepEqual([c.elapsed, c.duration], [60, 60]);
  const manual = await conClase({ clase: false }); ok(await manual.inicia.portal()); ok(await manual.termina.portal(0)); c = await manual.completada(); assert.deepEqual([c.pct, c.duration], [100, null]);
});

test('T2) el tiempo medido en el portal no se pierde al terminar por el enlace sin reloj', async () => {
  const e = await conClase({ clase: false }); ok(await e.inicia.portal());
  ok(await e.portal.post('/api/portal/routine-activity', { routineId: e.r.id, completedOn: dia(), kind: 'paused', elapsedSeconds: 125 })); ok(await e.unEjercicio(130));
  ok(await e.termina.enlace(undefined), 200);
  const c = await e.completada(); assert.deepEqual([c.elapsed, c.duration], [130, 130]);
});

test('T3) el portal devuelve tiempo y comentarios; actualizar uno conserva los demás y vaciar a propósito sí borra', async () => {
  const e = await conClase({ clase: false }); ok(await e.inicia.portal()); ok(await e.termina.portal(125));
  const opinar = extra => e.portal.post('/api/portal/routine-feedback', { routineId: e.r.id, completedOn: dia(), runNumber: 1, ...extra });
  ok(await opinar({ feeling: 'bien', difficulty: 'dificil', feedback: 'Me costó el remo' }), 200);
  const visto = (await e.portal.get('/api/portal/summary')).datos.routineCompletions[0];
  assert.deepEqual([visto.elapsed_seconds, visto.feeling, visto.difficulty, visto.feedback], [125, 'bien', 'dificil', 'Me costó el remo']);
  ok(await opinar({ feeling: 'excelente' }), 200); let c = await e.completada(); assert.deepEqual([c.feeling, c.difficulty, c.feedback], ['excelente', 'dificil', 'Me costó el remo']);
  const acceso = String((await api.post(`/api/clients/${e.id}/access-link`, {})).datos.url).split('acceso=')[1]; const sesion = (await api.post(`/api/auth/access-link/${acceso}`, { password: 'clave-del-portal-larga' })).datos.token;
  await conPantalla({ token: sesion, hash: '#portal-routines' }, async p => {
    await esperar(() => p.q('[data-portal-routine-feedback]'), { mensaje: 'formulario' });
    assert.equal(texto(p, '.routine-timer-clock'), '02:05'); assert.equal(p.q('[name=feeling]').value, 'excelente'); assert.equal(p.q('[name=feedback]').value, 'Me costó el remo');
    p.q('[name=feedback]').value = ''; p.q('[data-portal-routine-feedback]').dispatchEvent(new p.window.Event('submit', { bubbles: true, cancelable: true }));
    await esperar(async () => (await e.completada()).feedback === null, { mensaje: 'borrado' });
  });
  c = await e.completada(); assert.deepEqual([c.feeling, c.difficulty], ['excelente', 'dificil']);
});

test('T4) por enlace: detener el cronómetro conserva los segundos y continuar suma', async () => {
  const e = await conClase({ clase: false }); ok(await e.inicia.enlace());
  await conPantalla({ hash: `#rutina=${e.t}` }, async p => {
    await esperar(() => p.q('#public-toggle'), { mensaje: 'enlace' }); const toque = () => p.clic(p.q('#public-toggle')); const reloj = () => texto(p, '#public-reloj');
    toque(); p.evaluar('window.__real = Date.now; Date.now = () => window.__real() + 125000'); toque();
    assert.match(reloj(), /^02:0[5-6]$/); assert.match(texto(p, '#public-toggle'), /Continuar/);
    p.evaluar('Date.now = () => window.__real() + 500000'); await new Promise(r => setTimeout(r, 1100)); assert.match(reloj(), /^02:0[5-6]$/, 'en pausa no avanza');
    toque(); p.evaluar('Date.now = () => window.__real() + 510000'); p.clic(p.q('#public-terminar')); await esperar(async () => Boolean(await e.completada()), { mensaje: 'terminada' });
  });
  const c = await e.completada(); assert.ok(c.duration >= 135 && c.duration <= 140, `duró ${c.duration}`); assert.equal(c.elapsed, c.duration);
});

// ── 5. Tope de la reserva y redondeo del cumplimiento ───────────────────────
test('R1) reserva al 50 % de $250 y 12 clases: reserva + clases suman exactamente $250, en una o en varias facturas', async () => {
  const cortes = ['2030-01-10', '2030-02-10', '2030-03-10', '2030-04-10'];
  for (const tandas of [[12], [5, 7]]) {
    const id = await persona('Reserva', { cutoffDay: 10 });
    ok(await api.post(`/api/clients/${id}/billing-subscriptions`, { beneficiaryClientId: id, payerClientId: id, kind: 'monthly', price: 250, startsOn: '2029-12-01', sessionsReference: 12 }));
    ok(await api.post('/api/billing/invoices', { payerClientId: id, kind: 'mensual', cycleStart: '2029-12-10', cycleEnd: cortes[0], issuedOn: '2029-12-10', lines: [{ beneficiaryClientId: id, unitAmount: 250 }] }));
    await db`INSERT INTO schedule_reservations (owner_id, client_id, starts_on, ends_on, cuts, percent, created_by) VALUES (${ownerId}, ${id}, ${cortes[0]}, ${cortes[1]}, ${`{${cortes[0]},${cortes[1]}}`}::date[], 50, ${ownerId})`;
    await gen.runBillingGeneration(ownerId, cortes[0], 12); let d = 10;
    for (const [i, clases] of tandas.entries()) {
      for (let k = 0; k < clases; k += 1) await db`INSERT INTO sessions ${db({ client_id: id, starts_at: `2030-01-${d += 1}T12:15:00-05:00`, status: 'completed' })}`;
      await gen.runBillingGeneration(ownerId, cortes[i + 1], 12);
    }
    const lineas = await db`SELECT l.amount::float AS amount, l.quantity::int AS q, i.total::float AS total, sum(l.amount) OVER (PARTITION BY i.id)::float AS suma FROM billing_invoice_lines l JOIN billing_invoices i ON i.id = l.invoice_id WHERE l.beneficiary_client_id = ${id} AND i.cycle_start >= ${cortes[0]}`;
    assert.ok(lineas.every(l => l.total === l.suma), 'cada factura suma sus líneas');
    const delCiclo = lineas.filter(l => l.amount !== 250); assert.equal(delCiclo.reduce((s, l) => s + Math.round(l.amount * 100), 0), 25000, `${tandas}: ${JSON.stringify(delCiclo)}`);
    assert.equal(delCiclo.reduce((s, l) => s + l.q, 0), 13, 'la reserva y 12 clases');
  }
});

test('A1) el resumen de Asistencia suma y redondea una sola vez: 1 de 2 y 2 de 6 es 38 %', async () => {
  await conPantalla({ token, hash: '#calendar' }, async p => {
    await esperar(() => p.evaluar('data.clients?.length > 0'), { mensaje: 'datos' });
    const fila = (nombre, medibles, completadas) => ({ clientId: nombre, name: nombre, status: 'active', agendadas: medibles, futuras: 0, completadas, noShow: medibles - completadas, canceladasCliente: 0, pausadas: 0, medibles, puntosCumplimiento: completadas * 100, compliancePercent: Math.round(completadas * 100 / medibles) });
    p.evaluar(`attendanceReport = { periodKey: attendancePeriodKey(), clients: ${JSON.stringify([fila('A', 2, 1), fila('B', 6, 2)])}, period: { from: '2026-12-01', to: '2026-12-31' } }; attendanceReportLoading = false; renderAttendanceReport()`);
    const total = texto(p, '#attendance-totals');
    assert.match(total, /38\s?%/); assert.doesNotMatch(total, /37\s?%/);
  });
});

test('G1) la guía de cancelaciones dice lo que hace el servidor con las clases a crédito', async () => {
  await conPantalla({ token, hash: '#calendar' }, async p => {
    await esperar(() => p.evaluar('data.clients?.length > 0'), { mensaje: 'datos' }); p.evaluar('guiaDeCancelaciones()');
    const guia = texto(p, '.guia-cancelaciones'); assert.match(guia, /queda como cobrable/); assert.doesNotMatch(guia, /\$25|Julio|queda sin cobro|sin cobro automático/);
  });
});
