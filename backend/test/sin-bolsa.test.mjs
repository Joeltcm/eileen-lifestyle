// Sin bolsa de clases (Joel, 29-11-2026): con la facturación nueva las clases se cuentan del calendario dentro del
// ciclo de su factura, aunque pasen de las de referencia. No se abren saldos y pausar no exige uno. El sistema de saldos
// se retiró del código en la entrega 2 (29-11-2026).
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import postgres from 'postgres';
import { CREDENCIALES, SETUP_TOKEN, cliente, levantar } from './harness.mjs';

const hoyPa = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Panama' }).format(new Date());
const dias = (fecha, n) => { const d = new Date(`${fecha}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const instante = (fecha, hora = '10:00') => new Date(`${fecha}T${hora}:00-05:00`).toISOString();

let servidor; let api; let db;
before(async () => {
  servidor = await levantar();
  api = cliente(servidor.base);
  db = postgres(servidor.databaseUrl, { onnotice: () => {}, max: 2 });
  await api.post('/api/auth/setup', CREDENCIALES, { 'x-setup-token': SETUP_TOKEN });
  const login = await api.post('/api/auth/login', { email: CREDENCIALES.email, password: CREDENCIALES.password });
  api.usarToken(login.datos.token);
}, { timeout: 90_000 });
after(async () => { await db?.end({ timeout: 1 }).catch(() => {}); await servidor?.parar(); });

test('SB1) dar de alta un cliente de paquete no abre una bolsa de clases', async () => {
  const c = await api.post('/api/clients', { fullName: 'Paquete Sin Bolsa', billingModel: 'package', standardPrice: 280, cutoffDay: 15 });
  assert.equal(c.estado, 201, JSON.stringify(c.datos));
  const [{ n }] = await db`SELECT count(*)::int AS n FROM session_packages WHERE client_id = ${c.datos.id}`;
  assert.equal(n, 0);
});

test('SB2) pausar y reanudar funciona sin saldo de clases', async () => {
  const c = await api.post('/api/clients', { fullName: 'Pausa Sin Saldo', cutoffDay: 15 });
  const futura = await api.post('/api/sessions', { clientId: c.datos.id, startsAt: instante(dias(hoyPa(), 3)), durationMinutes: 60, mode: 'Presencial' });
  assert.equal(futura.estado, 201, JSON.stringify(futura.datos));
  const pausa = await api.post(`/api/clients/${c.datos.id}/package-pause`, { reason: 'Viaje' });
  assert.equal(pausa.estado, 201, JSON.stringify(pausa.datos));
  assert.equal('package' in pausa.datos, false, 'la pausa ya no habla de un paquete');
  assert.equal(pausa.datos.pause.package_id, null);
  const [enPausa] = await db`SELECT status FROM clients WHERE id = ${c.datos.id}`;
  assert.equal(enPausa.status, 'paused');
  const [sesion] = await db`SELECT paused_hold FROM sessions WHERE id = ${futura.datos.id}`;
  assert.equal(sesion.paused_hold, true, 'la clase agendada queda congelada');
  const reanudar = await api.post(`/api/client-pauses/${pausa.datos.pause.id}/resume`, {});
  assert.equal(reanudar.estado, 200, JSON.stringify(reanudar.datos));
  const [activo] = await db`SELECT status FROM clients WHERE id = ${c.datos.id}`;
  assert.equal(activo.status, 'active');
});

test('SB3) las clases del ciclo se cuentan del calendario, aunque pasen de la referencia', async () => {
  const hoy = hoyPa(); const inicio = dias(hoy, -10); const fin = dias(hoy, 20);
  const c = await api.post('/api/clients', { fullName: 'Bea Ciclo', cutoffDay: Number(inicio.slice(8, 10)) });
  const id = c.datos.id;
  const factura = await api.post('/api/billing/invoices', { payerClientId: id, kind: 'mensual', cycleStart: inicio, cycleEnd: fin, issuedOn: inicio,
    lines: [{ beneficiaryClientId: id, unitAmount: 100, description: 'Mensualidad (2 clases)', sessionsReference: 2 }] });
  assert.equal(factura.estado, 201, JSON.stringify(factura.datos));
  const agendar = async fecha => { const r = await api.post('/api/sessions', { clientId: id, startsAt: instante(fecha), durationMinutes: 60, mode: 'Presencial' }); assert.equal(r.estado, 201, JSON.stringify(r.datos)); return r.datos.id; };
  const dar = async fecha => { const sid = await agendar(fecha); const r = await api.post(`/api/sessions/${sid}/complete`, {}); assert.equal(r.estado, 200, JSON.stringify(r.datos)); };
  await dar(dias(hoy, -15));     // antes del ciclo: no cuenta
  await dar(inicio);             // el día de inicio es del ciclo anterior: no cuenta
  await dar(dias(hoy, -8)); await dar(dias(hoy, -5)); await dar(dias(hoy, -1));   // 3 dadas, una más que la referencia
  await agendar(dias(hoy, 4));   // agendada dentro del ciclo
  await agendar(dias(fin, 2));   // después del ciclo: no cuenta

  const fila = (await api.get('/api/clients')).datos.find(x => x.id === id);
  assert.deepEqual({ ...fila.ciclo_clases }, { inicio, fin, referencia: 2, dadas: 3, agendadas: 1 });
  const [{ n }] = await db`SELECT count(*)::int AS n FROM sessions WHERE client_id = ${id} AND package_debited`;
  assert.equal(n, 0, 'ninguna clase se descuenta de una bolsa');

  const diario = (await api.get(`/api/trainings/daily?date=${hoy}`)).datos.find(x => x.client_id === id);
  assert.equal(diario.ciclo_clases.dadas, 3, 'el registro rápido usa el mismo conteo');
});

test('SB4) sin factura que cubra hoy no se inventa un ciclo', async () => {
  const c = await api.post('/api/clients', { fullName: 'Sin Factura', cutoffDay: 10 });
  const fila = (await api.get('/api/clients')).datos.find(x => x.id === c.datos.id);
  assert.equal(fila.ciclo_clases, null);
});

// Pausas (29-11-2026): reanudar descongela desde el DÍA de la reanudación, y «Editar» → Activo reanuda la pausa abierta.
const claseCongelada = async (clientId, fecha, hora) => (await db`INSERT INTO sessions (client_id, starts_at, duration_minutes, mode, status, paused_hold)
  VALUES (${clientId}, ${instante(fecha, hora)}, 60, 'Presencial', 'scheduled', true) RETURNING id`)[0].id;
const congelada = async id => (await db`SELECT paused_hold FROM sessions WHERE id = ${id}`)[0].paused_hold;

test('SB5) reanudar descongela también la clase de esa misma mañana; las de días anteriores siguen en pausa', async () => {
  const c = (await api.post('/api/clients', { fullName: 'Reanuda de tarde', cutoffDay: 15 })).datos.id;
  const pausa = await api.post(`/api/clients/${c}/package-pause`, { reason: 'Viaje' });
  assert.equal(pausa.estado, 201, JSON.stringify(pausa.datos));
  const deHoy = await claseCongelada(c, hoyPa(), '00:01');
  const deAyer = await claseCongelada(c, dias(hoyPa(), -1), '10:00');
  const r = await api.post(`/api/client-pauses/${pausa.datos.pause.id}/resume`, {});
  assert.equal(r.estado, 200, JSON.stringify(r.datos));
  assert.equal(await congelada(deHoy), false, 'la clase de hoy ya no sale "Reservado (En Pausa)"');
  assert.equal(await congelada(deAyer), true, 'la de ayer cayó dentro de la pausa');
});

test('SB6) «Editar» → Activo con una pausa abierta la reanuda igual que el botón', async () => {
  const c = (await api.post('/api/clients', { fullName: 'Activa desde editar', cutoffDay: 15 })).datos.id;
  const futura = (await api.post('/api/sessions', { clientId: c, startsAt: instante(dias(hoyPa(), 3)), durationMinutes: 60, mode: 'Presencial' })).datos.id;
  const pausa = await api.post(`/api/clients/${c}/package-pause`, { reason: 'Lesión' });
  assert.equal(pausa.estado, 201, JSON.stringify(pausa.datos));
  assert.equal(await congelada(futura), true);
  const editado = await api.patch(`/api/clients/${c}`, { fullName: 'Activa desde editar', status: 'active' });
  assert.equal(editado.estado, 200, JSON.stringify(editado.datos));
  const [p] = await db`SELECT status FROM client_package_pauses WHERE id = ${pausa.datos.pause.id}`;
  assert.equal(p.status, 'resumed', 'la pausa se cierra');
  assert.equal((await db`SELECT status FROM clients WHERE id = ${c}`)[0].status, 'active');
  assert.equal(await congelada(futura), false, 'sus clases dejan de estar en pausa');
  const fila = (await api.get('/api/clients')).datos.find(x => x.id === c);
  assert.equal(fila.active_pause_id, null, 'el expediente ya no ofrece «Reanudar cliente»');
});

test('SB7) la migración 086 repara las clases que quedaron congeladas el día de la reanudación', async () => {
  const fs = await import('node:fs');
  const c = (await api.post('/api/clients', { fullName: 'Como Iraida', cutoffDay: 15 })).datos.id;
  const pausa = await api.post(`/api/clients/${c}/package-pause`, { reason: 'Viaje' });
  await api.post(`/api/client-pauses/${pausa.datos.pause.id}/resume`, {});
  // Como quedaba antes del arreglo: la clase de la mañana de la reanudación, todavía congelada.
  const deHoy = await claseCongelada(c, hoyPa(), '00:01');
  const deAyer = await claseCongelada(c, dias(hoyPa(), -1), '10:00');
  const otro = (await api.post('/api/clients', { fullName: 'Sigue en pausa', cutoffDay: 15 })).datos.id;
  await api.post(`/api/clients/${otro}/package-pause`, { reason: 'Viaje' });
  const delQueSigue = await claseCongelada(otro, hoyPa(), '00:01');
  await db.unsafe(fs.readFileSync(new URL('../migrations/086_descongelar_clases_del_dia_de_reanudar.sql', import.meta.url), 'utf8'));
  assert.equal(await congelada(deHoy), false);
  assert.equal(await congelada(deAyer), true, 'lo de antes de la reanudación no se toca');
  assert.equal(await congelada(delQueSigue), true, 'quien sigue en pausa no se toca');
});
