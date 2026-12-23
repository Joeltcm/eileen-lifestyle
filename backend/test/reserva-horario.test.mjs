// Reserva de horario al 50 %: una familia inventada (paga Rita $460, Iris $320 por 8 clases). Los ciclos se calculan desde hoy;
// las facturas se emiten con el reloj inyectado.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import postgres from 'postgres';
import { CREDENCIALES, SETUP_TOKEN, cliente, levantar } from './harness.mjs';
import { abrirPantalla, esperar } from './ui-harness.mjs';

let servidor; let api; let db; let dueño; let token; let gen; let dbModulo; let corte; let rita; let iris; let reserva;
const crear = async (nombre, extra = {}) => { const r = await api.post('/api/clients', { fullName: nombre, cutoffDay: 28, ...extra }); assert.equal(r.estado, 201, JSON.stringify(r.datos)); return r.datos.id; };
const concepto = async (b, p, price, extra = {}) => { const r = await api.post(`/api/clients/${b}/billing-subscriptions`, { beneficiaryClientId: b, payerClientId: p, kind: 'monthly', price, startsOn: '2026-01-01', sessionsReference: 8, ...extra }); assert.equal(r.estado, 201, JSON.stringify(r.datos)); };
const facturar = async (p, lineas, desde = corte[0], hasta = corte[1], kind = 'mensual') => { const r = await api.post('/api/billing/invoices', { payerClientId: p, kind, cycleStart: desde, cycleEnd: hasta, issuedOn: desde, lines: lineas.map(([id, unitAmount]) => ({ beneficiaryClientId: id, unitAmount })) }); assert.equal(r.estado, 201, JSON.stringify(r.datos)); return r.datos; };
const plan = (dia, horizonte = 0) => db.begin(tx => gen.planBillingGeneration(tx, dueño, dia, horizonte, 12));
const deFamilia = async (dia, horizonte) => (await plan(dia, horizonte)).filter(i => i.payerId === rita).map(i => [i.status, i.cycleStart, i.total, i.lines.map(l => [l.beneficiaryId === iris ? 'Iris' : 'Rita', l.amount])]);
const emitir = dia => gen.runBillingGeneration(dueño, dia, 12);
const clase = async (id, dia, status = 'scheduled') => (await db`INSERT INTO sessions ${db({ client_id: id, starts_at: `${dia}T12:15:00-05:00`, status })} RETURNING id, paused_hold`)[0];
const guardada = async id => (await db`SELECT paused_hold AS h FROM sessions WHERE id = ${id}`)[0].h;
const mas = (dia, n) => gen.addDays(dia, n);
const reservar = (id, body) => api.post(`/api/clients/${id}/schedule-reservation`, body);
const volver = (id, returnsOn) => api.post(`/api/schedule-reservations/${id}/release`, { returnsOn });

before(async () => {
  servidor = await levantar(); process.env.DATABASE_URL = servidor.databaseUrl; process.env.JWT_SECRET = 'secreto-de-pruebas-con-mas-de-treinta-y-dos-caracteres'; process.env.SETUP_TOKEN = SETUP_TOKEN;
  api = cliente(servidor.base); db = postgres(servidor.databaseUrl, { onnotice: () => {} });
  token = (await api.post('/api/auth/setup', CREDENCIALES, { 'x-setup-token': SETUP_TOKEN })).datos.token; api.usarToken(token); dueño = (await db`SELECT id FROM users LIMIT 1`)[0].id;
  gen = await import('../dist/billing-generator.js'); dbModulo = await import('../dist/db.js');
  const [{ hoy }] = await db`SELECT (now() AT TIME ZONE 'America/Panama')::date::text AS hoy`;
  // corte[0] = último corte facturado; corte[1] = el próximo; y los siguientes.
  corte = [gen.nextCutAfter(mas(hoy, -31), 28)]; while (corte.length < 8) corte.push(gen.nextCutAfter(corte.at(-1), 28));
  while (corte[1] <= hoy) corte.shift();
  rita = await crear('Rita Familia'); iris = await crear('Iris Viajera', { phone: '6000-0000' });
  await concepto(rita, rita, 460, { sessionsReference: 12 }); await concepto(iris, rita, 320); await facturar(rita, [[rita, 460], [iris, 320]]);
}, { timeout: 120_000 });
after(async () => { await db?.end({ timeout: 1 }).catch(() => {}); await dbModulo?.sql.end({ timeout: 1 }).catch(() => {}); await servidor?.parar(); });

test('RH1) reservar un ciclo: solo baja su parte, se guarda su horario y al siguiente vuelve a su precio', async () => {
  const antes = await clase(iris, corte[1]); const dentro = await clase(iris, mas(corte[1], 2)); const ultima = await clase(iris, corte[2]); const despues = await clase(iris, mas(corte[2], 1));
  const opciones = (await api.get(`/api/clients/${iris}/schedule-reservation`)).datos;
  assert.deepEqual(opciones.cycles.slice(0, 2).map(c => [c.cycleStart, c.cycleEnd, c.amount, c.payerName]), [[corte[1], corte[2], 320, 'Rita Familia'], [corte[2], corte[3], 320, 'Rita Familia']]);
  const r = await reservar(iris, { startsOn: corte[1], cycles: 1 }); assert.equal(r.estado, 201, JSON.stringify(r.datos)); reserva = r.datos; assert.equal(reserva.percent, 50);
  assert.deepEqual(await deFamilia(corte[1], 40), [['emitir', corte[1], 620, [['Iris', 160], ['Rita', 460]]], ['programada', corte[2], 780, [['Iris', 320], ['Rita', 460]]]]);
  assert.deepEqual(await Promise.all([antes, dentro, ultima, despues].map(s => guardada(s.id))), [false, true, true, false], 'el día de corte es del ciclo que termina');
  assert.equal((await clase(iris, mas(corte[1], 9))).paused_hold, true, 'las que crea el horario fijo también nacen reservadas');
  await db`UPDATE sessions SET starts_at = ${`${mas(corte[2], 3)}T12:15:00-05:00`} WHERE id = ${dentro.id}`; assert.equal(await guardada(dentro.id), false, 'movida fuera de la reserva vuelve a ser normal');
  const ficha = (await api.get('/api/clients')).datos.find(c => c.id === iris); assert.deepEqual([ficha.status, ficha.schedule_reservation.startsOn, ficha.schedule_reservation.endsOn], ['active', corte[1], corte[2]]);
});

test('RH2) su horario sigue ocupado; con una pausa sin cobro queda libre', async () => {
  const contiene = async dia => { const r = await api.get(`/api/availability?from=${dia}&to=${dia}`); assert.equal(r.estado, 200, JSON.stringify(r.datos)); return r.datos.dias[0].libres.includes('12:00'); };
  const pausada = await crear('Pablo Pausa'); const dia = mas(corte[1], 9); const otro = mas(corte[1], 10); await clase(pausada, otro);
  await api.post(`/api/clients/${pausada}/package-pause`, {});
  assert.deepEqual([await contiene(dia), await contiene(otro)], [false, true]);
});

test('RH3) vuelve antes: cada clase cobra solo la mitad que falta, en la factura siguiente; la marcada tarde pasa a la que sigue y nada se cobra dos veces', async () => {
  assert.equal((await emitir(corte[1])).created.length, 1);
  const [linea] = await db`SELECT l.description, l.amount::float AS amount, l.reservation_id FROM billing_invoice_lines l JOIN billing_invoices i ON i.id = l.invoice_id WHERE i.cycle_start = ${corte[1]} AND l.beneficiary_client_id = ${iris}`;
  assert.deepEqual([linea.description, linea.amount, linea.reservation_id], ['Reserva de horario (50 %)', 160, reserva.id]);
  const regreso = mas(corte[1], 20); const ultima = await clase(iris, mas(corte[1], 21)); assert.equal(await guardada(ultima.id), true);
  assert.deepEqual((await volver(reserva.id, regreso)).datos, { cancelled: false, endsOn: corte[2] }); assert.equal(await guardada(ultima.id), false);
  await db`UPDATE sessions SET status = 'completed' WHERE id = ${ultima.id}`; await clase(iris, mas(corte[1], 23), 'completed'); await clase(iris, mas(corte[1], 25), 'completed');
  const f = (await plan(corte[2])).find(i => i.payerId === rita); const extra = f.lines.find(l => l.lineType === 'sesion');
  assert.deepEqual([extra.quantity, extra.unitAmount, extra.amount, f.total], [3, 20, 60, 840]); assert.match(extra.description, /3 clases durante la reserva de horario, 50 % restante/);
  assert.equal((await emitir(corte[2])).created.length, 1); assert.equal((await emitir(corte[2])).created.length, 0);
  await clase(iris, mas(corte[1], 26), 'completed');   // marcada después de emitir
  const g = (await plan(corte[3])).find(i => i.payerId === rita); assert.deepEqual([g.lines.find(l => l.lineType === 'sesion').quantity, g.total], [1, 800]);
  const tarde = (await plan(mas(corte[3], 1))).find(i => i.payerId === rita); assert.deepEqual([tarde.status, tarde.total], ['omitida', 780]); assert.match(tarde.reason, /No agregues la 1 clase que Iris Viajera tomó durante su reserva: se cobra sola/);
});

test('RH4) nunca pasa de su mensualidad: 10 clases en un ciclo reservado cobran 8 mitades', async () => {
  for (let i = 1; i <= 6; i += 1) await clase(iris, mas(corte[1], i), 'completed');
  const g = (await plan(corte[3])).find(i => i.payerId === rita); assert.deepEqual([g.lines.find(l => l.lineType === 'sesion').quantity, g.total], [5, 880], '3 ya cobradas + 5 = 8 × $20 = $160');
});

test('RH5) dos ciclos y regreso en el primero: el segundo se cobra completo; antes de empezar, se quita del todo', async () => {
  const sola = await crear('Sofía Dos Ciclos'); await concepto(sola, sola, 200); await facturar(sola, [[sola, 200]]);
  const montos = async () => (await plan(corte[1], 70)).filter(i => i.payerId === sola).map(i => i.total);
  const r = await reservar(sola, { startsOn: corte[1], cycles: 2 }); assert.equal(r.estado, 201, JSON.stringify(r.datos)); assert.deepEqual(await montos(), [100, 100, 200].slice(0, (await montos()).length));
  assert.deepEqual((await volver(r.datos.id, mas(corte[1], 5))).datos, { cancelled: false, endsOn: corte[2] }); assert.deepEqual((await montos()).slice(0, 2), [100, 200]);
  assert.deepEqual((await volver(r.datos.id, corte[1])).datos, { cancelled: true, endsOn: null }); assert.deepEqual((await montos()).slice(0, 2), [200, 200]);
  assert.equal((await volver(r.datos.id, corte[1])).estado, 409);
});

test('RH6) lo que no se puede: ciclos ya facturados, dos reservas, pausar encima, a crédito, otra cuenta', async () => {
  const uno = await crear('Uno Límites'); await concepto(uno, uno, 200); await facturar(uno, [[uno, 200]]);
  assert.equal((await reservar(uno, { startsOn: corte[0], cycles: 1 })).estado, 409); assert.equal((await reservar(uno, { startsOn: corte[1], cycles: 4 })).estado, 400);
  const dos = await Promise.all([reservar(uno, { startsOn: corte[1], cycles: 1 }), reservar(uno, { startsOn: corte[1], cycles: 1 })]); assert.deepEqual(dos.map(r => r.estado).sort(), [201, 409]);
  const pausa = await api.post(`/api/clients/${uno}/package-pause`, {}); assert.equal(pausa.estado, 409); assert.match(pausa.datos.error, /horario reservado/);
  assert.equal((await api.patch(`/api/clients/${uno}`, { fullName: 'Uno Límites', status: 'paused' })).estado, 409);
  const cred = await crear('Carla Crédito'); await concepto(cred, cred, 25, { kind: 'credit' }); await facturar(cred, [[cred, 25]], corte[0], corte[1], 'credito');
  assert.deepEqual((await api.get(`/api/clients/${cred}/schedule-reservation`)).datos.cycles, []); assert.equal((await reservar(cred, { startsOn: corte[1], cycles: 1 })).estado, 409);
  assert.equal((await cliente(servidor.base).get(`/api/clients/${uno}/schedule-reservation`)).estado, 401);
  const [ajena] = await db`INSERT INTO users (email, password_hash, full_name, role) VALUES ('ajena@prueba.test', 'x', 'Ajena', 'trainer') RETURNING id`; const [deOtra] = await db`INSERT INTO clients (owner_id, full_name) VALUES (${ajena.id}, 'De Otra') RETURNING id`;
  assert.equal((await reservar(deOtra.id, { startsOn: corte[1], cycles: 1 })).estado, 404);
});

test('RH7) en pantalla a 375 px: reservar desde el expediente, ver el resumen y guardar el regreso', async () => {
  const ana = await crear('Ana Pantalla', { phone: '6123-4567' }); await concepto(ana, ana, 240); await facturar(ana, [[ana, 240]]);
  const p = await abrirPantalla({ baseApi: servidor.base, token, hash: '#clients', ancho: 375 }); await clase(ana, mas(corte[1], 2)); const dmy = dia => dia.split('-').reverse().join('-');
  const boton = texto => p.qa('button').find(b => b.textContent === texto); const enviar = form => form.dispatchEvent(new p.window.Event('submit', { bubbles: true, cancelable: true }));
  try {
    await esperar(() => p.evaluar('data.clients.length > 0'), { mensaje: 'clientes' }); p.evaluar(`clientDetail('${ana}')`); p.clic(await esperar(() => boton('Pausar o reservar horario'), { mensaje: 'botón' })); p.clic(p.q('#elegir-reserva'));
    const form = await esperar(() => p.q('#reserva-form'), { mensaje: 'reserva' }); assert.match(p.q('#reserva-resumen').textContent, /120\.00 en vez de .*240\.00/);
    assert.match(decodeURIComponent(p.q('#reserva-whatsapp').href), /Hola, Ana\. .*pagarías el 50 % de lo tuyo: .*120\.00/); enviar(form);
    p.clic(await esperar(() => boton('Horario reservado · volvió antes'), { mensaje: 'reservada' })); assert.match(p.document.body.textContent, new RegExp(`Horario reservado al 50 % · ${dmy(corte[1])} → ${dmy(corte[2])}`));
    p.evaluar(`calendarCursor = new Date('${mas(corte[1], 2)}T12:00:00'); renderAll()`); assert.equal(p.q('#session-control-copy').textContent, '2 clases · 1 en pausa o reservada', 'la reservada no se pide marcar');
    const fin = await esperar(() => p.q('#terminar-reserva-form'), { mensaje: 'regreso' }); fin.querySelector('[name=returnsOn]').value = corte[1]; enviar(fin);
    await esperar(() => boton('Pausar o reservar horario'), { mensaje: 'quitada' }); assert.equal(p.errores.length, 0, p.errores.join(' | '));
  } finally { await p.cerrar(); }
});
