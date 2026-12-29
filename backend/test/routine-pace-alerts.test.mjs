// Alertas de ritmo: aviso a la entrenadora cuando un cliente de rutinas se atrasa
// o cuando una rutina de viaje lleva 3+ días sin completar.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import postgres from 'postgres';
import { CREDENCIALES, SETUP_TOKEN, cliente, levantar } from './harness.mjs';

let server; let api; let db; let ownerId; let alertas; let dbModulo;
const addDays = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const hoy = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Panama', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

before(async () => {
  server = await levantar(); process.env.DATABASE_URL = server.databaseUrl; process.env.JWT_SECRET = 'secreto-de-pruebas-con-mas-de-treinta-y-dos-caracteres'; process.env.SETUP_TOKEN = SETUP_TOKEN;
  alertas = await import('../dist/routine-alerts.js'); dbModulo = await import('../dist/db.js');
  api = cliente(server.base);
  db = postgres(server.databaseUrl, { onnotice: () => {} });
  const setup = await api.post('/api/auth/setup', CREDENCIALES, { 'x-setup-token': SETUP_TOKEN });
  api.usarToken(setup.datos.token);
  ownerId = (await db`SELECT id FROM users WHERE email = ${CREDENCIALES.email}`)[0].id;
}, { timeout: 90_000 });
after(async () => { await db?.end({ timeout: 1 }).catch(() => {}); await dbModulo?.sql.end({ timeout: 1 }).catch(() => {}); await server?.parar(); });

test('RP1) la migración admite los tipos routine_pace y travel_overdue', async () => {
  const ref1 = crypto.randomUUID();
  await db`INSERT INTO notification_deliveries (user_id, kind, reference_id) VALUES (${ownerId}, 'routine_pace', ${ref1})`;
  const ref2 = crypto.randomUUID();
  await db`INSERT INTO notification_deliveries (user_id, kind, reference_id) VALUES (${ownerId}, 'travel_overdue', ${ref2})`;
  const rows = await db`SELECT kind FROM notification_deliveries WHERE reference_id IN (${ref1}, ${ref2}) ORDER BY kind`;
  assert.deepEqual(rows.map(r => r.kind), ['routine_pace', 'travel_overdue']);
  await db`DELETE FROM notification_deliveries WHERE reference_id IN (${ref1}, ${ref2})`;
});

const viajero = async (nombre, dias, extra = {}) => {
  const id = (await api.post('/api/clients', { fullName: nombre, cutoffDay: 1 })).datos.id;
  const [rutina] = await db`INSERT INTO routines (owner_id, title, sessions_per_week, exercises) VALUES (${ownerId}, ${`Viaje de ${nombre}`}, 2, '[]'::jsonb) RETURNING id`;
  const [envio] = await db`INSERT INTO routine_deliveries (owner_id, routine_id, client_id, kind, sent_at, routine_title, client_name, routine_version, summary_text, exercises_snapshot)
    VALUES (${ownerId}, ${rutina.id}, ${id}, ${extra.kind || 'travel_link'}, ${new Date(`${addDays(hoy(), -dias)}T10:00:00-05:00`)}, 'Rutina', ${nombre}, 1, 'x', '[]'::jsonb) RETURNING id`;
  return { id, rutina: rutina.id, envio: envio.id };
};
const deViaje = async id => (await alertas.rutinasDeViajeSinCompletar(hoy())).filter(x => x.client_id === id);

test('RP2) viaje sin completar: avisa del día 3 al 7; ni antes ni los envíos viejos', async () => {
  for (const [dias, avisa] of [[2, 0], [3, 1], [7, 1], [8, 0], [60, 0]]) assert.equal((await deViaje((await viajero(`Envío ${dias}`, dias)).id)).length, avisa, `${dias} días`);
  assert.equal((await deViaje((await viajero('Enlace normal', 4, { kind: 'link' })).id)).length, 0);
});

test('RP3) viaje: se avisa una sola vez, y no si la terminó (también en una versión nueva); a medias sí', async () => {
  const a = await viajero('Una Vez', 4); const [aviso] = await deViaje(a.id); assert.equal(aviso.reference_id, a.envio); assert.equal(aviso.dias_desde, 4);
  await db`INSERT INTO notification_deliveries (user_id, kind, reference_id) VALUES (${ownerId}, 'travel_overdue', ${aviso.reference_id})`; assert.equal((await deViaje(a.id)).length, 0);
  const b = await viajero('Cumplida', 4); const [v2] = await db`INSERT INTO routines (owner_id, title, sessions_per_week, exercises, root_routine_id, version) VALUES (${ownerId}, 'Viaje v2', 2, '[]'::jsonb, ${b.rutina}, 2) RETURNING id`;
  const [hecha] = await db`INSERT INTO routine_completions (routine_id, client_id, completed_on, completion_percent) VALUES (${v2.id}, ${b.id}, ${addDays(hoy(), -3)}, 50) RETURNING id`;
  await db`UPDATE routine_completions SET completed_at = NULL WHERE id = ${hecha.id}`; assert.equal((await deViaje(b.id)).length, 1, 'a medias');
  await db`UPDATE routine_completions SET completion_percent = 100, completed_at = now() WHERE id = ${hecha.id}`; assert.equal((await deViaje(b.id)).length, 0, 'terminada');
});

test('RP4) ritmo: quien se atrasa sale una sola vez; quien va al día, no', async () => {
  const [plan] = await db`INSERT INTO service_plans (owner_id, name, billing_model, price, service_type, routines_per_month, active) VALUES (${ownerId}, 'Rutinas', 'monthly', 90, 'rutinas', 8, true) RETURNING id`;
  const [rutina] = await db`INSERT INTO routines (owner_id, title, sessions_per_week, exercises) VALUES (${ownerId}, 'Ritmo', 2, '[]'::jsonb) RETURNING id`;
  // El ciclo empezó hace 10 días (o el 28 si cae más tarde): 8 rutinas al mes piden una cada 4 días.
  const cutoffDay = Math.min(28, Number(addDays(hoy(), -10).slice(8, 10))); const alta = async nombre => (await api.post('/api/clients', { fullName: nombre, cutoffDay, planId: plan.id })).datos.id;
  const atrasado = await alta('Va Tarde'); const puntual = await alta('Va Al Día');
  await db`INSERT INTO routine_completions (routine_id, client_id, completed_on, completion_percent) VALUES (${rutina.id}, ${puntual}, ${addDays(hoy(), -1)}, 100)`;
  const nombres = async () => (await alertas.clientesAtrasadosEnRutinas(hoy())).map(x => x.full_name);
  assert.deepEqual(await nombres(), ['Va Tarde']);
  const [aviso] = await alertas.clientesAtrasadosEnRutinas(hoy()); await db`INSERT INTO notification_deliveries (user_id, kind, reference_id) VALUES (${ownerId}, 'routine_pace', ${aviso.reference_id})`;
  assert.deepEqual(await nombres(), [], 'no se repite'); assert.ok(atrasado);
});
