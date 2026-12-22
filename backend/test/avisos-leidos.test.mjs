// Campanita: los avisos informativos se leen al verlos; los contratos por firmar dicen de quién son. Datos inventados.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { CREDENCIALES, SETUP_TOKEN, cliente, levantar } from './harness.mjs';
import { abrirPantalla, esperar } from './ui-harness.mjs';

let servidor; let api; let db; let token; let dueño; let persona; let rutina; let dia = 0;
const avisar = async (titulo, extra = {}) => {
  const [fila] = await db`INSERT INTO routine_activity_notifications ${db({ owner_id: dueño, client_id: persona.id, routine_id: rutina.id, completed_on: `2026-12-0${++dia}`, kind: 'viewed', title: titulo, body: 'Abrió el enlace', ...extra })} RETURNING id`;
  return fila.id;
};
const titulos = async (ruta = '/api/notifications') => (await api.get(ruta)).datos.filter(item => item.notificationId).map(item => `${item.title}${item.read ? ' (visto)' : ''}`);

before(async () => {
  servidor = await levantar(); api = cliente(servidor.base); db = postgres(servidor.databaseUrl, { onnotice: () => {} });
  token = (await api.post('/api/auth/setup', CREDENCIALES, { 'x-setup-token': SETUP_TOKEN })).datos.token; api.usarToken(token);
  dueño = (await db`SELECT id FROM users LIMIT 1`)[0].id; persona = (await api.post('/api/clients', { fullName: 'Persona Avisos', cutoffDay: 15 })).datos;
  rutina = (await api.post('/api/routines', { title: 'Rutina de avisos', sessionsPerWeek: 1, exercises: [{ name: 'Sentadilla', sets: 3, reps: '12' }], clientId: persona.id })).datos;
}, { timeout: 120_000 });
after(async () => { await db?.end({ timeout: 1 }).catch(() => {}); await servidor?.parar(); });

test('AV1) leer quita sólo los indicados y los propios; lo visto se repasa 7 días', async () => {
  const uno = await avisar('Aviso uno'); await avisar('Aviso dos'); await avisar('Aviso viejo', { read_at: new Date(Date.now() - 8 * 86400000) });
  const [ajeno] = await db`INSERT INTO users (email, password_hash, full_name, role) VALUES ('ajena@prueba.test', 'x', 'Ajena', 'trainer') RETURNING id`; const deOtra = await avisar('Aviso ajeno', { owner_id: ajeno.id });
  const r = await api.post('/api/notifications/read', { ids: [uno, deOtra, randomUUID()] }); assert.equal(r.estado, 200, JSON.stringify(r.datos)); assert.equal(r.datos.read, 1);
  assert.equal((await db`SELECT read_at FROM routine_activity_notifications WHERE id = ${deOtra}`)[0].read_at, null, 'no toca los de otra cuenta');
  assert.deepEqual(await titulos(), ['Aviso dos']); assert.deepEqual(await titulos('/api/notifications?conLeidos=1'), ['Aviso dos', 'Aviso uno (visto)']);
  for (const ids of [[], ['no-es-uuid'], undefined]) assert.equal((await api.post('/api/notifications/read', { ids })).estado, 400);
});

test('AV2) en pantalla: abrir la campanita baja el contador, y al reabrir quedan como ya vistos', async () => {
  await api.post('/api/sessions', { clientId: persona.id, startsAt: new Date(Date.now() - 3 * 3600_000).toISOString(), durationMinutes: 60 });
  const pendientes = (await api.get('/api/notifications')).datos.filter(item => !item.notificationId).length;
  const p = await abrirPantalla({ baseApi: servidor.base, token, hash: '#dashboard', ancho: 375 });
  try {
    const contador = () => p.q('#notification-count'); await esperar(() => contador().textContent === String(pendientes + 1), { mensaje: 'contador inicial' });
    p.clic(p.q('#notification-button')); await esperar(() => p.q('.notification-item.routine'), { mensaje: 'lista' }); assert.match(p.q('.notification-list').textContent, /Aviso dos/);
    await esperar(() => (pendientes ? contador().textContent === String(pendientes) : contador().hidden), { mensaje: 'el contador baja' });
    assert.ok(p.q('.notification-item.routine'), 'siguen en la lista mientras está abierta'); p.clic(p.q('#notification-button'));
    await esperar(() => p.q('.notification-item.leido'), { mensaje: 'ya vistos' }); assert.match(p.q('.notification-vistos').textContent, /Ya vistos/); assert.equal(p.errores.length, 0, p.errores.join(' | '));
  } finally { await p.cerrar(); }
  assert.deepEqual(await titulos(), []); assert.equal((await api.get('/api/notifications')).datos.length, pendientes, 'lo que pide una acción no se quita');
});

test('AV3) el Resumen dice de quién es el contrato por firmar y abre su expediente; los de perfiles de prueba no cuentan', async () => {
  const perfil = (await api.post('/api/clients', { fullName: 'Perfil Inventado', test: true, cutoffDay: 15 })).datos;
  // 7:47 p. m. en Panamá: en Greenwich ya es el día siguiente.
  const dia = new Date(Date.now() - 6 * 86400000 - 5 * 3600_000).toISOString().slice(0, 10); const enviado = new Date(`${dia}T19:47:00-05:00`); const visible = dia.split('-').reverse().join('-');
  for (const c of [persona, perfil]) await db`INSERT INTO client_contracts ${db({ owner_id: dueño, client_id: c.id, template_key: 'mensualidad', template_version: '1', status: 'enviado', body_text: 'Texto', values: db.json({}), sent_at: enviado })}`;
  const { datos } = await api.get('/api/contracts/pending-summary'); assert.deepEqual([datos.pending, datos.overdue, datos.contracts.map(item => item.full_name)], [1, 1, ['Persona Avisos']]);
  const p = await abrirPantalla({ baseApi: servidor.base, token, hash: '#dashboard', ancho: 375 });
  try {
    const aviso = await esperar(() => p.q('[data-contrato-cliente]'), { mensaje: 'aviso del contrato' }); assert.match(aviso.textContent, new RegExp(`Persona Avisos.*Enviado el ${visible} \\(hace [56] días\\)`));
    p.clic(aviso); await esperar(() => /Pendiente de firma/.test(p.q('#client-contracts')?.textContent || ''), { mensaje: 'expediente con su contrato' }); assert.match(p.q('#client-contracts').textContent, new RegExp(`Enviado ${visible}`), 'la misma fecha en el expediente'); assert.equal(p.errores.length, 0, p.errores.join(' | '));
  } finally { await p.cerrar(); }
});
