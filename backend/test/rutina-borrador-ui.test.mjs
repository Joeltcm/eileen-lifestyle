// La rutina a medias (sobre todo la que propone la IA) no se pierde: pregunta antes de cerrar, guarda un borrador y la app no se recarga con una ventana abierta.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { CREDENCIALES, SETUP_TOKEN, cliente, levantar } from './harness.mjs';
import { abrirPantalla, esperar } from './ui-harness.mjs';

let server, api, token, clientId;
const ok = (result, status = 201) => { assert.equal(result.estado, status, JSON.stringify(result.datos)); return result.datos; };
before(async () => {
  server = await levantar(); api = cliente(server.base);
  token = ok(await api.post('/api/auth/setup', CREDENCIALES, { 'x-setup-token': SETUP_TOKEN })).token; api.usarToken(token);
  clientId = ok(await api.post('/api/clients', { fullName: 'Lia Borrador Inventada', cutoffDay: 10 })).id;
}, { timeout: 90000 });
after(async () => { await server?.parar(); });

const abrir = async () => {
  const p = await abrirPantalla({ baseApi: server.base, token, ancho: 375 });
  await esperar(() => p.evaluar('typeof newRoutine === "function" && data?.clients?.length > 0'), { mensaje: 'aplicación cargada' });
  return p;
};
const claves = p => Object.keys(p.window.localStorage).filter(clave => clave.startsWith('eileen-borrador-rutina:'));
const escape = p => p.q('#modal').dispatchEvent(new p.window.Event('cancel', { cancelable: true }));
const pregunta = p => p.q('[data-pregunta-no]');
// Como si la página se recargara: la ventana desaparece sin pasar por la protección.
const caerse = p => p.evaluar('protegidoDelModal = null; modal.close()');
const proponer = async p => {
  p.evaluar(`{ const original = window.fetch; window.fetch = (url, opciones) => String(url).includes('/api/routines/suggest') ? Promise.resolve({ ok: true, status: 200, json: async () => ({ title: 'Propuesta IA', description: 'Fuerza', sessionsPerWeek: 2, exercises: [{ name: 'Remo inventado', sets: 3, reps: '12' }, { name: 'Zancada inventada', sets: 3, reps: '10' }] }) }) : original(url, opciones); }`);
  p.evaluar('newRoutine()'); p.cambiar(p.q('#routine-client'), clientId);
  p.clic(p.q('#routine-suggest')); p.q('.ia-panel textarea').value = 'Rutina de espalda y pierna'; p.clic(p.q('.ia-panel [data-enviar]'));
  await esperar(() => p.qa('.selected-exercise').length === 2, { mensaje: 'propuesta en el editor' });
};

test('BR1) tras «Proponer con IA», tocar fuera no hace nada; Escape y la × preguntan, y «Seguir editando» conserva todo', async () => {
  const p = await abrir();
  try {
    await proponer(p);
    p.clic(p.q('#modal')); await p.quieta(); assert.ok(p.q('#modal').open); assert.equal(pregunta(p), null, 'tocar el fondo no cierra ni pregunta');
    // El tercero es el cierre forzado del navegador, que no se puede cancelar.
    for (const cerrar of [() => escape(p), () => p.clic(p.q('.modal-close')), () => p.q('#modal').close()]) {
      cerrar(); assert.ok(pregunta(p), 'pregunta antes de cerrar'); assert.ok(p.q('#modal').open);
      p.clic(pregunta(p)); await p.quieta(20);
      assert.equal(p.q('#routine-form [name="title"]').value, 'Propuesta IA'); assert.equal(p.qa('.selected-exercise').length, 2);
    }
    p.clic(p.q('.modal-close')); p.clic(p.q('[data-pregunta-si]')); await p.quieta(20);
    assert.equal(p.q('#modal').open, false); assert.deepEqual(claves(p), [], 'descartar borra el borrador');
    p.evaluar('newRoutine()'); assert.equal(pregunta(p), null); p.clic(p.q('.modal-close')); assert.equal(p.q('#modal').open, false, 'sin cambios cierra sin preguntar');
    assert.deepEqual(p.errores, []);
  } finally { await p.cerrar(); }
});

test('BR2) si la página se cae, el borrador vuelve completo al abrir el editor; al guardar desaparece y no duplica', async () => {
  const p = await abrir();
  try {
    await proponer(p); p.cambiar(p.q('#routine-form [name="title"]'), 'Mi rutina corregida'); p.cambiar(p.q('#routine-due'), '2027-01-20');
    await esperar(() => /Mi rutina corregida/.test(p.window.localStorage.getItem(claves(p)[0]) || ''), { mensaje: 'borrador guardado' });
    caerse(p); assert.equal(claves(p).length, 1);
    p.evaluar('newRoutine()'); assert.match(p.q('.routine-repeat-dialog').textContent, /Mi rutina corregida.*\d{2}-\d{2}-\d{4}, con 2 ejercicios/);
    p.clic(pregunta(p)); await esperar(() => p.qa('.selected-exercise').length === 2 && p.q('#routine-due').value === '2027-01-20', { mensaje: 'borrador recuperado' });
    assert.equal(p.q('#routine-form [name="title"]').value, 'Mi rutina corregida'); assert.equal(p.q('#routine-client').value, clientId);
    p.q('#routine-form').dispatchEvent(new p.window.Event('submit', { bubbles: true, cancelable: true }));
    await esperar(() => !p.q('#modal').open, { mensaje: 'rutina guardada' });
    await p.quieta(1200); assert.deepEqual(claves(p), []);
    assert.equal((await api.get('/api/routines')).datos.filter(item => item.title === 'Mi rutina corregida').length, 1);
    p.evaluar('newRoutine()'); assert.equal(pregunta(p), null, 'ya no ofrece nada'); assert.deepEqual(p.errores, []);
  } finally { await p.cerrar(); }
});

test('BR3) editar una rutina: el borrador es de esa rutina, no de otra; salir de la sesión los borra', async () => {
  const rutina = ok(await api.post('/api/routines', { title: 'Para editar', description: 'x', sessionsPerWeek: 1, clientId, exercises: [{ name: 'Puente inventado', sets: 3, reps: '10' }] }));
  const p = await abrir();
  try {
    const editar = () => p.evaluar(`newRoutine(data.routines.find(item => item.id === '${rutina.id}'))`);
    editar(); p.clic(p.q('.modal-close')); assert.equal(p.q('#modal').open, false, 'abrir y cerrar sin tocar no pregunta');
    editar(); p.cambiar(p.q('[data-exercise-reps="0"]'), '15'); await esperar(() => /editar-/.test(claves(p)[0] || ''), { mensaje: 'borrador de la edición' }); caerse(p);
    p.evaluar('newRoutine()'); assert.equal(pregunta(p), null, 'una rutina nueva no ofrece el borrador de otra'); p.clic(p.q('.modal-close'));
    editar(); p.clic(pregunta(p)); await esperar(() => p.q('[data-exercise-reps="0"]').value === '15', { mensaje: 'edición recuperada' });
    p.evaluar('logout()'); assert.deepEqual(claves(p), []); assert.deepEqual(p.errores, []);
  } finally { await p.cerrar(); }
});
