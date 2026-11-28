// Un solo cliente de DeepSeek para rutinas e InBody: misma lectura del JSON y mismos errores.
// Antes las rutinas usaban JSON.parse estricto y fallaban si el modelo envolvía la respuesta en ```json … ```.
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL = 'postgres://prueba'; process.env.JWT_SECRET = 'j'.repeat(40); process.env.SETUP_TOKEN = 's'.repeat(20); process.env.DEEPSEEK_API_KEY = 'clave-de-prueba';
const { suggestRoutine, modifyRoutine } = await import('../dist/routine-suggestions.js');
const { jsonFromModel } = await import('../dist/deepseek.js');

const catalogo = [
  { name: 'Sentadilla', section: 'tren_inferior', machine: null, freeWeight: 'Mancuernas' },
  { name: 'Plancha', section: 'core', machine: null, freeWeight: null }
];
const respuestaModelo = { title: 'Fuerza', description: 'D', warmup: 'W', cooldown: 'C', stretching: 'S', sessionsPerWeek: 3, rationale: 'r',
  exercises: [{ name: 'Sentadilla', sets: 3, reps: '12', block: 1, rounds: 3 }, { name: 'Inventado', sets: 3, reps: '10' }] };

async function conModelo(contenido, fn, status = 200) {
  const original = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: status < 400, status, json: async () => (status < 400 ? { choices: [{ finish_reason: 'stop', message: { content: contenido } }] } : { error: { message: 'mal' } }) });
  try { return await fn(); } finally { globalThis.fetch = original; }
}

test('DS1) una rutina envuelta en un bloque de código se lee igual', async () => {
  const envuelta = '```json\n' + JSON.stringify(respuestaModelo) + '\n```';
  const propuesta = await conModelo(envuelta, () => suggestRoutine({ descripcion: 'fuerza', catalogo, historial: [], condiciones: [], repetirGrupos: false }));
  assert.deepEqual(propuesta.exercises.map(e => e.name), ['Sentadilla']);
  assert.deepEqual(propuesta.descartados, ['Inventado']);
});

test('DS2) modificar usa el mismo filtro de catálogo y la misma lectura', async () => {
  const propuesta = await conModelo('Aquí está: ' + JSON.stringify(respuestaModelo), () => modifyRoutine({
    ejerciciosActuales: [{ name: 'Plancha', sets: 3, reps: '30 seg' }], tituloActual: 'Base', instruccion: 'cambia la plancha', catalogo, condiciones: [] }));
  assert.deepEqual(propuesta.exercises.map(e => e.name), ['Sentadilla']);
  assert.deepEqual(propuesta.descartados, ['Inventado']);
});

test('DS3) los errores del modelo se explican igual en todos los usos', async () => {
  await assert.rejects(conModelo('no es json', () => suggestRoutine({ descripcion: 'x', catalogo, historial: [], condiciones: [], repetirGrupos: false })), /no devolvió una rutina legible/);
  await assert.rejects(conModelo('', () => suggestRoutine({ descripcion: 'x', catalogo, historial: [], condiciones: [], repetirGrupos: false }), 401), /clave de DeepSeek no es válida/);
  assert.throws(() => jsonFromModel('{roto', 'mensaje propio'), /mensaje propio/);
});
