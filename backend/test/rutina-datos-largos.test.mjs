// Una rutina con indicaciones largas se guarda, y si algo no vale el aviso dice qué ejercicio y qué campo.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { CREDENCIALES, SETUP_TOKEN, cliente, levantar } from './harness.mjs';
import { abrirPantalla, esperar } from './ui-harness.mjs';

let server, api, token;
const largo = '12 por lado, pausa de 3 segundos abajo y subir en 1 segundo';
const rutina = (extra = {}, ejercicio = {}) => ({ title: 'Rutina inventada', description: 'x', sessionsPerWeek: 2, exercises: [{ name: 'Puente inventado', sets: 3, reps: '10' }, { name: 'Remo inventado', sets: 3, reps: '10', ...ejercicio }], ...extra });
before(async () => {
  server = await levantar(); api = cliente(server.base);
  token = (await api.post('/api/auth/setup', CREDENCIALES, { 'x-setup-token': SETUP_TOKEN })).datos.token; api.usarToken(token);
}, { timeout: 90000 });
after(async () => { await server?.parar(); });

test('L1) repeticiones y peso largos se guardan completos, al crear y al editar', async () => {
  const creada = await api.post('/api/routines', rutina({}, { reps: largo, weight: largo })); assert.equal(creada.estado, 201, JSON.stringify(creada.datos));
  const editada = await api.patch(`/api/routines/${creada.datos.id}`, rutina({ title: 'Rutina editada' }, { reps: `${largo}.`, weight: largo })); assert.equal(editada.estado, 200, JSON.stringify(editada.datos));
  const guardada = (await api.get('/api/routines')).datos.find(item => item.title === 'Rutina editada');
  assert.equal(guardada.exercises[1].reps, `${largo}.`); assert.equal(guardada.exercises[1].weight, largo);
});

test('L2) el rechazo nombra el ejercicio y el campo', async () => {
  const error = async cuerpo => { const r = await api.post('/api/routines', cuerpo); assert.equal(r.estado, 400); return r.datos.error; };
  assert.equal(await error(rutina({}, { reps: 'x'.repeat(161) })), 'Revisa el ejercicio 2 («Remo inventado»), repeticiones / tiempo: es muy largo, el máximo es 160 caracteres.');
  assert.equal(await error(rutina({}, { sets: 30 })), 'Revisa el ejercicio 2 («Remo inventado»), series: el máximo es 20.');
  assert.equal(await error(rutina({ title: 'A' })), 'Revisa «nombre de la rutina»: debe tener al menos 2 caracteres.');
  assert.equal(await error(rutina({ dueOn: '20261-12-29' })), 'Revisa «fecha límite»: el valor no es válido.');
});

test('L3) en la pantalla: se escribe una indicación larga y la rutina se guarda', async () => {
  const p = await abrirPantalla({ baseApi: server.base, token, ancho: 375 });
  try {
    await esperar(() => p.evaluar('typeof newRoutine === "function" && Array.isArray(data?.clients)'), { mensaje: 'aplicación cargada' });
    p.evaluar(`newRoutine(null, false, { title: 'Desde pantalla', description: 'x', sessionsPerWeek: 2, exercises: [{ name: 'Remo inventado', sets: 3, reps: '12' }] })`);
    const reps = p.q('[data-exercise-reps="0"]'); assert.equal(reps.maxLength, 160); p.cambiar(reps, largo);
    p.q('#routine-form').dispatchEvent(new p.window.Event('submit', { bubbles: true, cancelable: true }));
    await esperar(() => !p.q('#modal').open, { mensaje: 'rutina guardada' });
    assert.equal((await api.get('/api/routines')).datos.find(item => item.title === 'Desde pantalla').exercises[0].reps, largo);
    assert.deepEqual(p.errores, []);
  } finally { await p.cerrar(); }
});
