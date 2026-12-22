// Informes de composición corporal (v374): instantánea, notas, PDF, permisos,
// portal y pantalla a 375 px. Mediciones inventadas.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CREDENCIALES, SETUP_TOKEN, cliente, levantar } from './harness.mjs';
import { abrirPantalla, esperar } from './ui-harness.mjs';
import { pdfText } from './pdf-texto.mjs';

let servidor; let api; let token;
before(async () => {
  servidor = await levantar(); api = cliente(servidor.base);
  await api.post('/api/auth/setup', CREDENCIALES, { 'x-setup-token': SETUP_TOKEN });
  token = (await api.post('/api/auth/login', { email: CREDENCIALES.email, password: CREDENCIALES.password })).datos.token;
  api.usarToken(token);
}, { timeout: 120_000 });
after(async () => { await servidor?.parar(); });

const H40 = { weightKg: 70.4, skeletalMuscleMassKg: 28.9, bodyFatMassKg: 17.1, bmi: 24.3, percentBodyFat: 24.3, inBodyScore: 70, waistHipRatio: 0.88, visceralFatLevel: 5, basalMetabolicRateKcal: 1480, upperBalanceCode: 0 };
const crear = async (fullName, extra = {}) => { const r = await api.post('/api/clients', { fullName, cutoffDay: 15, ...extra }); assert.equal(r.estado, 201, JSON.stringify(r.datos)); return r.datos; };
const medir = async (clientId, testedAt, values, deviceModel = 'H40') => (await api.post('/api/inbody', { clientId, testedAt, deviceModel, values, confidence: {}, extractionStatus: 'ready' })).datos;
const informar = (clientId, assessmentId, extra = {}, quien = api) => quien.post(`/api/clients/${clientId}/body-composition/reports`, { assessmentId, ...extra });
const bajar = async (path, conToken = token) => { const r = await fetch(servidor.base + path, { headers: { Authorization: `Bearer ${conToken}` } }); const bytes = Buffer.from(await r.arrayBuffer()); return { estado: r.status, bytes, tipo: r.headers.get('content-type'), nombre: r.headers.get('content-disposition'), cache: r.headers.get('cache-control') }; };
const paginas = bytes => (bytes.toString('latin1').match(/\/Type \/Page\b(?!s)/g) || []).length;
const deInforme = id => `/api/body-composition/reports/${id}/pdf`;
const entrar = async (clientId, clave) => { const enlace = await api.post(`/api/clients/${clientId}/access-link`, {}); const acceso = await api.post(`/api/auth/access-link/${String(enlace.datos.url).split('acceso=')[1]}`, { password: clave }); const portal = cliente(servidor.base); portal.usarToken(acceso.datos.token); return { portal, token: acceso.datos.token }; };

test('IN1) la pantalla y el PDF nombran, redondean y clasifican igual', async () => {
  process.env.DATABASE_URL ??= 'postgres://no-usada@127.0.0.1:1/no_usada'; process.env.JWT_SECRET ??= 'j'.repeat(40); process.env.SETUP_TOKEN ??= SETUP_TOKEN;
  const pdf = await import('../dist/body-composition/metrics.js');
  const app = readFileSync(new URL('../../app.js', import.meta.url), 'utf8');
  const bloque = app.slice(app.indexOf('const inbodyMetricas = {'), app.indexOf('const chipCambio ='));
  const web = new Function(`${bloque}; return { inbodyMetricas, inbodyMasDatos, inbodySegmentos, inbodyConEscala, inbodyDireccion, clasificarInbody, cambioInbody };`)();
  assert.deepEqual(pdf.metrics, web.inbodyMetricas); assert.deepEqual(pdf.extraKeys, web.inbodyMasDatos); assert.deepEqual(pdf.segments, web.inbodySegmentos); assert.deepEqual(pdf.rangeKeys, web.inbodyConEscala); assert.deepEqual(pdf.direction, web.inbodyDireccion);
  for (const key of [...pdf.rangeKeys, 'ecwRatio']) for (const sexo of ['female', 'male', null]) for (const edad of [null, 17, 18, 40]) for (const valor of [0.359, 0.36, 0.39, 0.391, 0.4, 0.401, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95, 5, 9, 10, 18, 18.5, 20, 15, 24.9, 25, 28, 30]) {
    const a = pdf.classify(key, valor, sexo, edad); const b = web.clasificarInbody(key, valor, sexo, edad); assert.deepEqual([a.tone, a.text, a.scale], [b.tono, b.texto, b.escala], `${key} ${sexo} ${edad} ${valor}`);
  }
  for (const key of Object.keys(pdf.metrics)) for (const [ahora, antes] of [[10, 9], [9, 10], [9, 9]]) {
    const a = pdf.changeOf(key, { [key]: ahora }, { [key]: antes }); const b = web.cambioInbody(key, { [key]: ahora }, { [key]: antes }); assert.deepEqual([a.value, a.tone, a.text], [b.valor, b.tono, b.texto.replace(/^[▲▼] /, '')], key);
  }
  assert.equal(pdf.changeOf('weightKg', { weightKg: 1 }, {}), null); assert.equal(web.cambioInbody('weightKg', { weightKg: 1 }, undefined), null);
});

test('IN2) el PDF trae los valores guardados, las notas y los datos del equipo anterior, en dos páginas', async () => {
  const c = await crear('Ana Muñoz', { sex: 'male', birthDate: '1990-01-01', heightCm: 173 });
  await medir(c.id, '2026-03-01T15:00:00.000Z', { ...H40, weightKg: 66, percentBodyFat: 20, trunkLeanKg: 23.5, trunkFatKg: 7, totalBodyWaterL: 38.1, heightCm: 172 }, 'InBody580');
  await medir(c.id, '2026-06-01T15:00:00.000Z', { ...H40, weightKg: 69 }); const ultima = await medir(c.id, '2026-12-22T00:59:39.000Z', H40);
  const r = await informar(c.id, ultima.id, { observations: 'Buen avance 💪.\nSeguir así.', goals: 'Bajar grasa', nextEvaluation: '2027-02-15' }); assert.equal(r.estado, 201, JSON.stringify(r.datos)); assert.equal(r.datos.shared_at, null);
  const pdf = await bajar(deInforme(r.datos.id)); assert.equal(pdf.estado, 200); assert.match(pdf.tipo, /pdf/); assert.match(pdf.nombre, /composicion-corporal-ana-munoz-21-12-2026\.pdf/); assert.match(pdf.cache, /no-store/); assert.equal(paginas(pdf.bytes), 2);
  // Cada texto del PDF sale en trozos: se compara sin espacios.
  const texto = pdfText(pdf.bytes).replace(/\s/g, '');
  for (const esperado of ['AnaMuñoz', 'Hombre·36años·173cm', 'EileendePrueba', '21-12-20267:59p.m.', 'InBodyH40', '70.4kg', '28.9kg', '24.3%', '1480kcal', 'Sobreelrango', 'Normal', 'InBody580·01-03-2026', '38.1L', '23.50kg', '+1.4kg', '+4.4kg', '+4.3pp', 'Buenavance.', 'Seguirasí.', 'Bajargrasa', '15-02-2027']) assert.ok(texto.includes(esperado), `${esperado} en ${texto}`);
  assert.doesNotMatch(texto, /NaN|undefined|Infinity|22-12-20267/);
});

test('IN3) queda congelado hasta que se guarda de nuevo; hay uno por medición', async () => {
  const c = await crear('Congelada'); const m = await medir(c.id, '2026-11-01T15:00:00.000Z', H40);
  const id = (await informar(c.id, m.id)).datos.id;
  await medir(c.id, '2026-10-01T15:00:00.000Z', { ...H40, weightKg: 81.7 });
  assert.doesNotMatch(pdfText((await bajar(deInforme(id))).bytes), /81\.7/);
  const otra = await informar(c.id, m.id, { goals: 'Meta nueva' }); assert.equal(otra.datos.id, id);
  assert.match(pdfText((await bajar(deInforme(id))).bytes), /81\.7/);
  const { reports } = (await api.get(`/api/clients/${c.id}/body-composition/reports`)).datos; assert.equal(reports.length, 1); assert.equal(reports[0].goals, 'Meta nueva');
  // Una medición posterior no entra en el informe de una anterior.
  await medir(c.id, '2026-12-01T15:00:00.000Z', { ...H40, weightKg: 92.6 }); await informar(c.id, m.id); assert.doesNotMatch(pdfText((await bajar(deInforme(id))).bytes), /92\.6/);
});

test('IN4) notas muy largas pasan de página sin perderse; fecha y longitud se validan', async () => {
  const c = await crear('Notas Largas'); const m = await medir(c.id, '2026-11-01T15:00:00.000Z', H40);
  const largo = `${'Texto largo de prueba para el informe. '.repeat(37)}FINAL`.slice(-1500);
  const r = await informar(c.id, m.id, { observations: largo, goals: largo }); assert.equal(r.estado, 201);
  assert.equal((pdfText((await bajar(deInforme(r.datos.id))).bytes).replace(/\s/g, '').match(/FINAL/g) || []).length, 2);
  assert.equal((await informar(c.id, m.id, { observations: 'x'.repeat(1501) })).estado, 400); assert.equal((await informar(c.id, m.id, { nextEvaluation: '2026-02-31' })).estado, 400);
});

test('IN5) el portal sólo da los compartidos y propios; dejar de compartir, papelera y borrado lo cierran', async () => {
  const a = await crear('Portal Uno', { email: 'uno@prueba.test' }); const b = await crear('Portal Dos', { email: 'dos@prueba.test' }); const m = await medir(a.id, '2026-11-01T15:00:00.000Z', H40);
  const uno = await entrar(a.id, 'clave-del-portal-larga'); const dos = await entrar(b.id, 'clave-del-portal-larga');
  const id = (await informar(a.id, m.id)).datos.id; const ruta = `/api/portal/body-composition/reports/${id}/pdf`; const visibles = async () => (await uno.portal.get('/api/portal/summary')).datos.bodyReports.length;
  assert.equal((await bajar(ruta, uno.token)).estado, 404); assert.equal(await visibles(), 0);
  await informar(a.id, m.id, { shared: true }); assert.equal(await visibles(), 1);
  const propio = await bajar(ruta, uno.token); assert.equal(propio.estado, 200); assert.match(propio.tipo, /pdf/);
  assert.equal((await bajar(ruta, dos.token)).estado, 404); assert.equal((await dos.portal.get('/api/portal/summary')).datos.bodyReports.length, 0);
  assert.ok((await bajar(deInforme(id), uno.token)).estado >= 401, 'la ruta de Eileen no sirve al cliente'); assert.ok((await informar(a.id, m.id, {}, uno.portal)).estado >= 401); assert.equal((await bajar(ruta, 'nada')).estado, 401); assert.equal((await bajar(ruta)).estado, 403);
  await api.delete(`/api/inbody/${m.id}`); assert.equal((await bajar(ruta, uno.token)).estado, 404); assert.equal(await visibles(), 0); assert.equal((await informar(a.id, m.id)).estado, 404);
  await api.post(`/api/inbody/${m.id}/restore`, {}); assert.equal(await visibles(), 1);
  await informar(a.id, m.id, { shared: false }); assert.equal((await bajar(ruta, uno.token)).estado, 404);
  await informar(a.id, m.id, { shared: true }); assert.equal((await api.delete(`/api/body-composition/reports/${id}`)).estado, 200); assert.equal((await bajar(ruta, uno.token)).estado, 404);
  assert.equal((await informar(b.id, m.id)).estado, 404, 'medición de otro cliente');
});

test('IN6) en pantalla: crear, ver, editar conservando las notas; en un demo no se ofrece compartir', async () => {
  const c = await crear('Pantalla Informe'); const m = await medir(c.id, '2026-11-01T16:20:00.000Z', H40);
  const demo = await crear('Demo Informe', { demo: true }); await medir(demo.id, '2026-11-01T15:00:00.000Z', H40);
  const p = await abrirPantalla({ baseApi: servidor.base, token, hash: '#clients', ancho: 375 });
  try {
    p.clic(await esperar(() => p.q(`[data-composicion="${c.id}"]`), { mensaje: 'tarjeta' }));
    p.clic(await esperar(() => p.q('#crear-informe'), { mensaje: 'crear informe' }));
    p.q('#informe-form [name="observations"]').value = 'Nota <b>segura</b>'; p.q('#informe-form [name="shared"]').checked = true; p.q('#informe-form').requestSubmit();
    const marco = await esperar(() => p.q('.pdf-preview iframe'), { mensaje: 'vista previa' }); const pdf = await fetch(servidor.base + new URL(marco.src).pathname); assert.equal(pdf.status, 200); assert.match(pdf.headers.get('content-type'), /pdf/);
    p.window.eval(`bodyCompositionView(${JSON.stringify(c.id)})`);
    const editar = await esperar(() => p.q('[data-editar-informe]'), { mensaje: 'informe en la lista' }); assert.equal(p.q('#crear-informe'), null); assert.match(p.q('#cc-informes').textContent, /01-11-2026 11:20 a\. m\..*Notas compartidas en el portal/s);
    p.clic(editar); assert.equal(p.q('#informe-form [name="observations"]').value, 'Nota <b>segura</b>'); assert.equal(p.q('#informe-form [name="shared"]').checked, true); assert.ok(p.q('#eliminar-informe'));
    p.window.eval(`bodyCompositionView(${JSON.stringify(demo.id)})`); p.clic(await esperar(() => p.q('#crear-informe'), { mensaje: 'crear en demo' })); assert.equal(p.q('#informe-form [name="shared"]'), null);
    assert.equal(p.errores.length, 0, p.errores.join(' | '));
  } finally { await p.cerrar(); }
  assert.equal((await api.get(`/api/clients/${c.id}/body-composition/reports`)).datos.reports[0].assessment_id, m.id);
});

test('IN7) el PDF compara contra otro día y descarta la estatura que no cuadra; la revisión avisa', async () => {
  const c = await crear('Pdf Mismo Dia', { sex: 'female' }); const lectura = { ...H40, weightKg: 73.7, bmi: 27.4 };
  await medir(c.id, '2026-11-01T15:00:00.000Z', { ...lectura, heightCm: 154.9 }, 'InBody770'); await medir(c.id, '2026-12-22T00:29:00.000Z', { ...lectura, weightKg: 71 }); const ultima = await medir(c.id, '2026-12-22T01:04:00.000Z', { ...lectura, weightKg: 72 });
  const texto = pdfText((await bajar(deInforme((await informar(c.id, ultima.id)).datos.id))).bytes).replace(/\s/g, '');
  assert.ok(texto.includes('medicióndel01-11-2026')); assert.ok(texto.includes('-1.7kg')); assert.doesNotMatch(texto, /154\.9|155cm|NaN/);
  const { validateInBodyValues } = await import('../dist/inbody-analysis.js');
  assert.match(validateInBodyValues({ ...lectura, heightCm: 154.9 }).join(), /154\.9 cm\) no cuadra.*unos 164 cm/); assert.match(validateInBodyValues({ ...lectura, heightCm: 162.6 }).join(), /no cuadra/); assert.doesNotMatch(validateInBodyValues({ ...lectura, heightCm: 164 }).join(), /cuadra/);
});

test('IN8) la unidad se elige junto a los valores, vale para Eileen, el portal y el PDF, y los datos siguen en kilos', async () => {
  const c = await crear('Pdf En Libras', { sex: 'female' }); const otro = await crear('Sigue En Kilos'); await medir(otro.id, '2026-11-01T15:00:00.000Z', H40);
  await medir(c.id, '2026-10-01T15:00:00.000Z', { ...H40, weightKg: 72, rightArmLeanKg: 2.5, rightArmFatKg: 1 }, 'InBody770'); const m = await medir(c.id, '2026-11-01T15:00:00.000Z', { ...H40, weightKg: 70 });
  const { id } = (await informar(c.id, m.id, { shared: true })).datos; const texto = async () => pdfText((await bajar(deInforme(id))).bytes).replace(/\s/g, '');
  const enKilos = await texto(); assert.ok(enKilos.includes('70.0kg') && enKilos.includes('-2.0kg')); assert.doesNotMatch(enKilos, /\dlb/);
  const p = await abrirPantalla({ baseApi: servidor.base, token, hash: '#clients', ancho: 375 });
  try {
    p.clic(await esperar(() => p.q(`[data-composicion="${c.id}"]`), { mensaje: 'tarjeta' })); await esperar(() => p.q('.cc-unidad'), { mensaje: 'selector' });
    assert.match(p.q('.cc-grid').textContent, /70\.0 kg▼ -2\.0 kg/); assert.equal(p.q('[data-unidad="kg"]').getAttribute('aria-pressed'), 'true');
    p.clic(p.q('[data-unidad="lb"]')); await esperar(() => /154\.3 lb/.test(p.q('.cc-grid').textContent), { mensaje: 'en libras' });
    const seccion = p.q('#composicion-corporal').textContent; assert.match(seccion, /▼ -4\.4 lb/); assert.match(seccion, /5\.51 lb/, 'segmentos'); assert.doesNotMatch(seccion.replace('Ver los pesos enkglb', ''), /\d kg/, 'ningún peso se queda en kilos'); assert.doesNotMatch(seccion, /NaN/);
    assert.match(p.q(`[data-composicion="${c.id}"]`).textContent, /154\.3 lb/); assert.match(p.q(`[data-composicion="${otro.id}"]`).textContent, / kg/, 'cada cliente en la suya');
    assert.match(p.q('#progress-list').textContent, /-?\d+\.\d lb/); assert.equal(p.errores.length, 0, p.errores.join(' | '));
  } finally { await p.cerrar(); }
  const enLibras = await texto(); assert.ok(enLibras.includes('154.3lb') && enLibras.includes('-4.4lb') && enLibras.includes('5.51lb')); assert.doesNotMatch(enLibras, /\dkg|NaN/);
  assert.equal((await api.get(`/api/inbody?clientId=${c.id}`)).datos.find(x => x.id === m.id).values.weightKg, 70, 'el dato guardado no cambia');
  for (const unit of ['g', '', null]) assert.equal((await api.put(`/api/clients/${c.id}/weight-unit`, { unit })).estado, 400);
  assert.equal((await api.put('/api/portal/weight-unit', { unit: 'kg' })).estado, 403, 'la ruta del portal es del cliente');
});

test('IN9) el cliente la cambia en su portal: valores, registros de peso y su PDF salen en libras, y Eileen lo ve igual', async () => {
  const c = await crear('Portal En Libras', { email: 'libras@prueba.test' }); const m = await medir(c.id, '2026-11-01T15:00:00.000Z', { ...H40, weightKg: 70 }); const { id } = (await informar(c.id, m.id, { shared: true })).datos;
  const suyo = await entrar(c.id, 'clave-del-portal-larga'); assert.ok((await suyo.portal.post('/api/portal/weight-logs', { weight: 70, measuredAt: '2026-11-02T17:00:00.000Z' })).estado < 300);
  const q = await abrirPantalla({ baseApi: servidor.base, token: suyo.token, ancho: 375 });
  try {
    await esperar(() => q.q('#portal-inbody [data-unidad="lb"]'), { mensaje: 'selector en el portal' });
    assert.match(q.q('#portal-inbody').textContent, /70\.0 kg/); q.clic(q.q('#portal-inbody [data-unidad="lb"]'));
    await esperar(() => /154\.3 lb/.test(q.q('#portal-inbody').textContent), { mensaje: 'portal en libras' }); assert.equal(q.q('#portal-inbody [data-unidad="lb"]').getAttribute('aria-pressed'), 'true');
    assert.match(q.q('#portal-reports-list').textContent, /02-11-2026154\.3 lb/); assert.equal(q.q('#portal-weight-unit').value, 'lb'); assert.equal(q.errores.length, 0, q.errores.join(' | '));
  } finally { await q.cerrar(); }
  const pdf = pdfText((await bajar(`/api/portal/body-composition/reports/${id}/pdf`, suyo.token)).bytes).replace(/\s/g, ''); assert.ok(pdf.includes('154.3lb'));
  assert.equal((await api.get('/api/clients')).datos.find(x => x.id === c.id).weight_unit, 'lb');
});

test('IN10) el cliente siempre abre su PDF al día; las notas sólo si se comparten, y los informes anteriores aparte', async () => {
  const c = await crear('Portal Informes', { email: 'informes@prueba.test' }); const suyo = await entrar(c.id, 'clave-del-portal-larga'); const ruta = '/api/portal/body-composition/pdf';
  assert.equal((await bajar(ruta, suyo.token)).estado, 404, 'sin mediciones'); assert.equal((await bajar(ruta)).estado, 403, 'es del cliente');
  const vieja = await medir(c.id, '2026-10-01T15:00:00.000Z', { ...H40, weightKg: 72 }); const nueva = await medir(c.id, '2026-11-01T15:00:00.000Z', { ...H40, weightKg: 70 });
  const texto = async () => { const r = await bajar(ruta, suyo.token); assert.equal(r.estado, 200); return pdfText(r.bytes).replace(/\s/g, ''); };
  await informar(c.id, nueva.id, { observations: 'Notaprivada' });
  const sinNotas = await texto(); assert.ok(sinNotas.includes('70.0kg') && sinNotas.includes('-2.0kg') && sinNotas.includes('01-10-2026')); assert.doesNotMatch(sinNotas, /Notaprivada|PortalDos|PortalUno/);
  await informar(c.id, nueva.id, { observations: 'Notacompartida', shared: true }); assert.match(await texto(), /Notacompartida/);
  const mirar = async revisar => { const q = await abrirPantalla({ baseApi: servidor.base, token: suyo.token, ancho: 375 }); try { await esperar(() => q.q('#portal-informes-corporales'), { mensaje: 'tarjeta de informes' }); await revisar(q); assert.equal(q.errores.length, 0, q.errores.join(' | ')); } finally { await q.cerrar(); } };
  const anteriores = q => [...q.q('#portal-reports-list').querySelectorAll('[data-portal-informe]')].map(boton => boton.textContent.replace(/\s/g, ' '));
  await mirar(async q => {
    assert.deepEqual(anteriores(q), [], 'el de la última medición ya es «Ver PDF»');
    for (const caja of ['#portal-inbody', '#portal-reports-list']) { q.clic(q.q(`${caja} [data-portal-pdf]`)); await esperar(() => q.q('.pdf-preview a[download="composicion-corporal-01-11-2026.pdf"]'), { mensaje: `PDF con descarga desde ${caja}` }); q.q('.pdf-preview').remove(); }
  });
  await informar(c.id, vieja.id, { shared: true }); await mirar(q => assert.deepEqual(anteriores(q), ['Informe del 01-10-2026']));
  const otra = await medir(c.id, '2026-10-01T18:30:00.000Z', H40); await informar(c.id, otra.id, { shared: true });
  await mirar(q => { const [a, b] = anteriores(q); assert.match(a, /01-10-2026 1:30/); assert.match(b, /01-10-2026 10:00/); });
});
