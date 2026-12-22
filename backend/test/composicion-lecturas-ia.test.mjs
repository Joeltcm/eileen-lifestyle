// Lectura de reportes InBody con IA (v373): hora impresa, puntaje de cada hoja,
// unión de páginas, conflictos y datos avanzados en pantalla. Cifras inventadas.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import postgres from 'postgres';
import { CREDENCIALES, SETUP_TOKEN, cliente, levantar } from './harness.mjs';
import { abrirPantalla, esperar } from './ui-harness.mjs';

let servidor; let api; let token; let sql; let analisis; let lecturas;
before(async () => {
  servidor = await levantar(); api = cliente(servidor.base);
  process.env.DATABASE_URL ??= 'postgres://no-usada@127.0.0.1:1/no_usada'; process.env.JWT_SECRET ??= 'j'.repeat(40); process.env.SETUP_TOKEN ??= SETUP_TOKEN;
  analisis = await import('../dist/inbody-analysis.js'); lecturas = await import('../dist/body-composition/ai-readings.js');
  sql = postgres(servidor.databaseUrl, { max: 1 });
  await api.post('/api/auth/setup', CREDENCIALES, { 'x-setup-token': SETUP_TOKEN });
  token = (await api.post('/api/auth/login', { email: CREDENCIALES.email, password: CREDENCIALES.password })).datos.token;
  api.usarToken(token);
}, { timeout: 120_000 });
after(async () => { await sql?.end(); await servidor?.parar(); });

const crear = async (fullName, extra = {}) => (await api.post('/api/clients', { fullName, cutoffDay: 15, ...extra })).datos;
const medir = async (clientId, testedAt, values, deviceModel, extractionStatus = 'ready') => { const r = await api.post('/api/inbody', { clientId, testedAt, deviceModel, values, confidence: {}, extractionStatus }); assert.ok(r.estado < 300, JSON.stringify(r.datos)); return r.datos; };
const lectura = (testedAt, values) => ({ testedAt, values, confidence: {}, warnings: [] });
const guardar = (clientId, ...pages) => sql.begin(tx => lecturas.saveReadings(tx, clientId, lecturas.mergeReadings(pages)));
const abrir = async (id, fn) => {
  const p = await abrirPantalla({ baseApi: servidor.base, token, hash: '#clients', ancho: 375 });
  try {
    await esperar(() => p.q('#clients [data-client], [data-composicion]'), { mensaje: 'clientes' });
    p.window.eval(`bodyCompositionView(${JSON.stringify(id)})`);
    await esperar(() => p.q('#composicion-corporal'), { mensaje: 'análisis abierto' });
    await fn(p); assert.equal(p.errores.length, 0, p.errores.join(' | '));
  } finally { await p.cerrar(); }
};

test('LI1) la fecha y la hora se toman como están impresas, en hora de Panamá', () => {
  const casos = {
    '2026-07-12T11:11': '2026-07-12T16:11:00.000Z', '2026-07-12T11:11:00-05:00': '2026-07-12T16:11:00.000Z', '2026-07-12T11:11:00Z': '2026-07-12T16:11:00.000Z',
    '12.07.2026. 11:11': '2026-07-12T16:11:00.000Z', '12.07.26. 21:30': '2026-07-13T02:30:00.000Z', '12.07.2026 3:05 PM': '2026-07-12T20:05:00.000Z', '12/07/2026 12:15 a. m.': '2026-07-12T05:15:00.000Z',
    '2026-07-12': '2026-07-12T17:00:00.000Z', '12.07.26.': '2026-07-12T17:00:00.000Z', '2026-07-12T00:00:00': '2026-07-12T17:00:00.000Z', '2026-07-12T29:99': '2026-07-12T17:00:00.000Z'
  };
  for (const [texto, esperado] of Object.entries(casos)) assert.equal(analisis.reportDate(texto), esperado, texto);
  for (const malo of ['2026-02-31', '31.02.2026 10:00', 'ayer', '2026-13-01']) assert.equal(analisis.reportDate(malo), null, malo);
});

test('LI2) cada hoja conserva su puntaje; en un historial de varias fechas sólo la última', () => {
  const leer = fechas => analisis.validateExtraction({ deviceModel: 'InBody380', warnings: [], measurements: fechas.map(testedAt => ({ testedAt, values: { weightKg: 60, inBodyScore: 74 }, confidence: {} })) }, 'hoja.jpg').measurements;
  assert.equal(leer(['2025-10-04T15:30'])[0].values.inBodyScore, 74);
  assert.deepEqual(leer(['2026-07-12', '2025-10-04']).map(m => m.values.inBodyScore), [74, undefined]);
});

test('LI3) una página sin hora se une a la hoja de ese día; dos hojas del mismo día quedan aparte', () => {
  const hoja = { documentId: 'hoja', deviceModel: 'InBody580', measurements: [lectura('2026-07-12T16:11:00.000Z', { weightKg: 71, inBodyScore: 74 })] };
  const historial = { documentId: 'historial', deviceModel: null, measurements: [lectura('2026-07-12T17:00:00.000Z', { bmi: 23 })] };
  for (const orden of [[hoja, historial], [historial, hoja]]) {
    const unidas = lecturas.mergeReadings(orden); assert.equal(unidas.length, 1);
    assert.deepEqual([unidas[0].documentId, unidas[0].testedAt, unidas[0].values], ['hoja', '2026-07-12T16:11:00.000Z', { weightKg: 71, inBodyScore: 74, bmi: 23 }]);
  }
  const tarde = { ...hoja, documentId: 'tarde', measurements: [lectura('2026-07-12T22:00:00.000Z', { weightKg: 71.4 })] };
  assert.equal(lecturas.mergeReadings([hoja, tarde]).length, 2); assert.equal(lecturas.mergeReadings([hoja, tarde, historial]).length, 3);
});

test('LI4) releer un reporte guardado sin hora es conflicto y no lo cambia; el CSV del mismo día no estorba', async () => {
  const c = await crear('Relectura'); const doc = null;
  await medir(c.id, '2026-07-12T17:00:00.000Z', { weightKg: 70 }, 'InBody580');
  const pagina = (testedAt, values) => ({ documentId: doc, deviceModel: 'InBody580', measurements: [lectura(testedAt, values)] });
  const r = await guardar(c.id, pagina('2026-07-12T16:11:00.000Z', { weightKg: 99 }));
  assert.deepEqual([r.assessments.length, r.conflicts], [0, ['2026-07-12T16:11:00.000Z']]);
  const [igual] = await sql`SELECT values FROM inbody_assessments WHERE client_id = ${c.id}`; assert.equal(igual.values.weightKg, 70);
  // En revisión sí se actualiza, y toma la hora.
  await medir(c.id, '2026-08-01T17:00:00.000Z', { weightKg: 70 }, 'InBody580', 'review');
  assert.equal((await guardar(c.id, pagina('2026-08-01T15:20:00.000Z', { weightKg: 71 }))).assessments.length, 1);
  const agosto = await sql`SELECT tested_at, values, extraction_status FROM inbody_assessments WHERE client_id = ${c.id} AND tested_at >= '2026-08-01'`;
  assert.deepEqual([agosto.length, agosto[0].tested_at.toISOString(), agosto[0].values.weightKg, agosto[0].extraction_status], [1, '2026-08-01T15:20:00.000Z', 71, 'review']);
  // Releída sin hora, conserva la que ya tenía.
  await guardar(c.id, pagina('2026-08-01T17:00:00.000Z', { weightKg: 71.5 }));
  const [releida] = await sql`SELECT tested_at, values FROM inbody_assessments WHERE client_id = ${c.id} AND tested_at >= '2026-08-01'`;
  assert.deepEqual([releida.tested_at.toISOString(), releida.values.weightKg], ['2026-08-01T15:20:00.000Z', 71.5]);
  // Dos horas reales distintas del mismo día conviven; el CSV sólo choca si la hora es la misma.
  await sql`UPDATE inbody_assessments SET extraction_status = 'ready' WHERE client_id = ${c.id}`;
  assert.equal((await guardar(c.id, pagina('2026-08-01T22:00:00.000Z', { weightKg: 72 }))).assessments.length, 1);
  const d = await crear('Con Csv'); const csv = await medir(d.id, '2026-12-22T00:59:39.000Z', { weightKg: 70 }, 'H40'); await sql`UPDATE inbody_assessments SET source = 'csv' WHERE id = ${csv.id}`;
  assert.equal((await guardar(d.id, pagina('2026-12-21T17:00:00.000Z', { weightKg: 70.5 }))).assessments.length, 1);
});

test('LI5) confirmar varias hojas juntas conserva el puntaje y la hora de cada una', async () => {
  const c = await crear('Varias Hojas', { sex: 'male' });
  await medir(c.id, '2025-10-04T20:30:00.000Z', { weightKg: 65, inBodyScore: 74 }, 'InBody380', 'review');
  await medir(c.id, '2025-11-07T17:00:00.000Z', { weightKg: 67, inBodyScore: 72 }, 'InBody380', 'review');
  await medir(c.id, '2026-07-12T16:11:00.000Z', { weightKg: 71, inBodyScore: 75 }, 'InBody580', 'review');
  await abrir(c.id, async p => {
    p.clic(p.q('#review-inbody')); const form = await esperar(() => p.q('#inbody-review-form'), { mensaje: 'revisión' });
    assert.deepEqual([...form.querySelectorAll('[data-inbody-key="inBodyScore"]')].map(i => i.value), ['74', '72', '75']);
    assert.deepEqual([...form.querySelectorAll('[data-inbody-time]')].map(i => i.value), ['15:30', '', '11:11']);
    form.requestSubmit(); await esperar(() => p.q('.cc-cabecera'), { mensaje: 'análisis al confirmar' });
    assert.match(p.q('.cc-cabecera').textContent, /12-07-2026 11:11 a\. m\./); assert.doesNotMatch(p.q('.cc-historial').textContent, /12:00/);
  });
  const filas = await sql`SELECT tested_at, values, extraction_status FROM inbody_assessments WHERE client_id = ${c.id} ORDER BY tested_at`;
  assert.deepEqual(filas.map(f => [f.tested_at.toISOString(), f.values.inBodyScore, f.extraction_status]), [['2025-10-04T20:30:00.000Z', 74, 'ready'], ['2025-11-07T17:00:00.000Z', 72, 'ready'], ['2026-07-12T16:11:00.000Z', 75, 'ready']]);
});

test('LI6) tras una H40 siguen a la vista los datos avanzados, con fecha y equipo y sin mezclar segmentos', async () => {
  const c = await crear('Con Avanzados', { sex: 'female' });
  await medir(c.id, '2026-03-01T15:00:00.000Z', { weightKg: 60, visceralFatAreaCm2: 80, trunkLeanKg: 20, leftLegLeanKg: 6.66 }, 'InBody770');
  await medir(c.id, '2026-07-12T16:11:00.000Z', { weightKg: 61, basalMetabolicRateKcal: 1300, totalBodyWaterL: 33.3, trunkLeanKg: 21, rightArmLeanKg: 2.2 }, 'InBody580');
  await medir(c.id, '2026-12-01T15:00:00.000Z', { weightKg: 62, basalMetabolicRateKcal: 1350 }, 'H40');
  await abrir(c.id, async p => {
    const bloques = p.qa('.cc-anterior').map(b => b.textContent); assert.equal(bloques.length, 2);
    assert.match(bloques[0], /InBody 580 · 12-07-2026/); assert.match(bloques[0], /33\.3 L/); assert.match(bloques[0], /21\.00 kg/); assert.doesNotMatch(bloques[0], /1300|Pierna/, 'lo que la última sí trae no se repite');
    assert.match(bloques[1], /InBody 770 · 01-03-2026/); assert.match(bloques[1], /80\.0 cm²/); assert.doesNotMatch(bloques[1], /Por segmento/);
    const texto = p.q('#composicion-corporal').textContent; assert.match(texto, /del 12-07-2026 \(InBody 580\)/); assert.match(texto, /equipos distintos \(InBody 770, InBody 580, InBody H40\)/); assert.doesNotMatch(texto, /NaN|undefined/);
  });
  const s = await crear('Solo H40'); await medir(s.id, '2026-11-01T15:00:00.000Z', { weightKg: 60 }, 'H40'); await medir(s.id, '2026-12-01T15:00:00.000Z', { weightKg: 61 }, 'H40');
  await abrir(s.id, async p => { assert.equal(p.q('.cc-anterior'), null); assert.doesNotMatch(p.q('#composicion-corporal').textContent, /equipos distintos|\(InBody/); });
});
