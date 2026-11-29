// Sin bolsa de clases (Joel, 29-11-2026): con la facturación nueva las clases se cuentan del calendario dentro del
// ciclo de su factura, aunque pasen de las de referencia. No se abren saldos y pausar no exige uno.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import postgres from 'postgres';
import { CREDENCIALES, SETUP_TOKEN, cliente, levantar } from './harness.mjs';

async function levantarCon(entorno) {
  const previo = {};
  for (const [k, v] of Object.entries(entorno)) { previo[k] = process.env[k]; process.env[k] = v; }
  try { return await levantar(); } finally { for (const [k, v] of Object.entries(previo)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
}
const hoyPa = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Panama' }).format(new Date());
const dias = (fecha, n) => { const d = new Date(`${fecha}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const instante = (fecha, hora = '10:00') => new Date(`${fecha}T${hora}:00-05:00`).toISOString();

let servidor; let api; let db;
before(async () => {
  servidor = await levantarCon({ LEGACY_BILLING_GENERATION: 'off', NEW_BILLING_GENERATION: 'on' });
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
  assert.equal(pausa.datos.package, null);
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
