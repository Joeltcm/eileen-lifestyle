// Composición corporal, Fase 2, en la aplicación real a 375 px: el sexo sale del
// expediente, rangos, fecha de Panamá, evolución y secciones según el equipo.
// Todas las mediciones son inventadas.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { CREDENCIALES, SETUP_TOKEN, cliente, levantar } from './harness.mjs';
import { abrirPantalla, esperar } from './ui-harness.mjs';

let servidor; let api; let token;
before(async () => {
  servidor = await levantar(); api = cliente(servidor.base);
  await api.post('/api/auth/setup', CREDENCIALES, { 'x-setup-token': SETUP_TOKEN });
  token = (await api.post('/api/auth/login', { email: CREDENCIALES.email, password: CREDENCIALES.password })).datos.token;
  api.usarToken(token);
}, { timeout: 120_000 });
after(async () => { await servidor?.parar(); });

const H40 = { weightKg: 70.4, skeletalMuscleMassKg: 28.9, softLeanMassKg: 48.7, bodyFatMassKg: 17.1, bmi: 24.3, percentBodyFat: 24.3, basalMetabolicRateKcal: 1480, inBodyScore: 70, waistHipRatio: 0.88, visceralFatLevel: 5, upperLowerBalanceCode: 0, upperBalanceCode: 0, lowerBalanceCode: 2, legMuscleLevel: 6 };
const crear = async (fullName, extra = {}) => { const r = await api.post('/api/clients', { fullName, cutoffDay: 15, ...extra }); assert.equal(r.estado, 201, JSON.stringify(r.datos)); return r.datos; };
const medir = async (clientId, testedAt, values, deviceModel = 'H40') => { const r = await api.post('/api/inbody', { clientId, testedAt, deviceModel, values, confidence: {}, extractionStatus: 'ready' }); assert.ok(r.estado < 300, JSON.stringify(r.datos)); };
const abrir = async (id, fn) => {
  const p = await abrirPantalla({ baseApi: servidor.base, token, hash: '#clients', ancho: 375 });
  try {
    p.clic(await esperar(() => p.q(`[data-composicion="${id}"]`), { mensaje: 'acceso al análisis en la tarjeta' }));
    await esperar(() => p.q('#composicion-corporal'), { mensaje: 'análisis abierto' });
    await fn(p);
    assert.equal(p.errores.length, 0, p.errores.join(' | '));
  } finally { await p.cerrar(); }
};
const estado = (p, key) => p.q(`[data-rango="${key}"] .cc-estado`)?.textContent;

test('AN1) el sexo se guarda, se conserva al editar otro campo, se puede vaciar y rechaza valores ajenos', async () => {
  const c = await crear('Sexo Guardado', { sex: 'female' }); assert.equal(c.sex, 'female');
  assert.equal((await api.patch(`/api/clients/${c.id}`, { fullName: 'Sexo Guardado Dos' })).datos.sex, 'female');
  assert.equal((await api.patch(`/api/clients/${c.id}`, { fullName: 'Sexo Guardado Dos', sex: '' })).datos.sex, null);
  assert.ok((await api.patch(`/api/clients/${c.id}`, { fullName: 'Sexo Guardado Dos', sex: 'otro' })).estado >= 400);
});

test('AN2) sin sexo no clasifica; al registrarlo en el expediente vuelve al análisis ya clasificado', async () => {
  const c = await crear('Sin Sexo'); await medir(c.id, '2026-12-22T00:59:39.000Z', H40);
  await abrir(c.id, async p => {
    const texto = p.q('#composicion-corporal').textContent;
    assert.match(texto, /21-12-2026/, 'fecha de Panamá, no la de UTC'); assert.doesNotMatch(texto, /22-12-2026|2026-12-2/);
    assert.match(texto, /Medición inicial/); assert.match(texto, /Código 2/); assert.match(texto, /Equilibrado/);
    assert.doesNotMatch(texto, /Agua corporal|por segmento|Hidratación|Tendencia desde|Evolución completa/, 'nada que el H40 no mida');
    assert.equal(estado(p, 'bmi'), 'Normal'); assert.equal(estado(p, 'visceralFatLevel'), 'Normal');
    assert.equal(estado(p, 'percentBodyFat'), 'Falta el sexo'); assert.equal(estado(p, 'waistHipRatio'), 'Falta el sexo');
    p.clic(p.q('#completar-sexo'));
    const select = await esperar(() => p.q('#edit-client-form [name="sex"]'), { mensaje: 'campo sexo' });
    select.value = 'female'; p.q('#edit-client-form').requestSubmit();
    await esperar(() => estado(p, 'percentBodyFat') === 'En rango', { mensaje: 'análisis con rango de mujer' });
    assert.equal(estado(p, 'waistHipRatio'), 'Sobre el rango'); assert.equal(p.q('#completar-sexo'), null);
  });
});

test('AN3) el mismo valor se lee distinto en hombre; un menor de edad no se clasifica', async () => {
  const h = await crear('Hombre Adulto', { sex: 'male', birthDate: '1990-01-01' }); await medir(h.id, '2026-11-01T17:00:00.000Z', H40);
  await abrir(h.id, async p => { assert.equal(estado(p, 'percentBodyFat'), 'Sobre el rango'); assert.equal(estado(p, 'waistHipRatio'), 'En rango'); assert.match(p.q('.cc-cabecera').textContent, /Hombre · 36 años/); });
  const m = await crear('Menor De Edad', { birthDate: '2012-01-01' }); await medir(m.id, '2026-11-01T17:00:00.000Z', H40);
  await abrir(m.id, async p => { assert.match(estado(p, 'bmi'), /menor de edad/); assert.match(estado(p, 'percentBodyFat'), /menor de edad/); assert.equal(p.q('.cc-escala'), null); assert.equal(p.q('#completar-sexo'), null); });
});

test('AN4) límites y colores: IMC 25 y visceral 10 ya son ámbar; % de grasa 28 en mujer sigue en verde; IMC 30 es rojo', async () => {
  const c = await crear('En El Limite', { sex: 'female' }); await medir(c.id, '2026-11-01T17:00:00.000Z', { ...H40, bmi: 25, visceralFatLevel: 10, percentBodyFat: 28 });
  await abrir(c.id, async p => { const color = key => p.q(`[data-rango="${key}"]`).className; assert.equal(estado(p, 'bmi'), 'Sobrepeso'); assert.match(color('bmi'), /warn/); assert.equal(estado(p, 'visceralFatLevel'), 'Elevado'); assert.match(color('visceralFatLevel'), /warn/); assert.equal(estado(p, 'percentBodyFat'), 'En rango'); assert.match(color('percentBodyFat'), /good/); });
  const d = await crear('En Rojo'); await medir(d.id, '2026-11-01T17:00:00.000Z', { ...H40, bmi: 30, visceralFatLevel: 15 });
  await abrir(d.id, async p => { assert.equal(estado(p, 'bmi'), 'Obesidad'); assert.match(p.q('[data-rango="bmi"]').className, /bad/); assert.equal(estado(p, 'visceralFatLevel'), 'Alto'); });
});

test('AN5) otro InBody muestra agua y segmentos; con varias mediciones hay cambios y evolución', async () => {
  const c = await crear('Tres Mediciones', { sex: 'female' });
  await medir(c.id, '2026-09-01T17:00:00.000Z', { weightKg: 73, skeletalMuscleMassKg: 25, percentBodyFat: 33, bodyFatMassKg: 24 }, 'InBody770');
  await medir(c.id, '2026-10-01T17:00:00.000Z', { weightKg: 72, skeletalMuscleMassKg: 25.5, percentBodyFat: 32, bodyFatMassKg: 23 }, 'InBody770');
  await medir(c.id, '2026-11-01T17:00:00.000Z', { weightKg: 71, skeletalMuscleMassKg: 26, percentBodyFat: 30.5, bodyFatMassKg: 21.7, totalBodyWaterL: 34.9, ecwRatio: 0.387, trunkLeanKg: 21.5, trunkFatKg: 11, rightArmLeanKg: 2.5 }, 'InBody770');
  await abrir(c.id, async p => {
    const texto = p.q('#composicion-corporal').textContent;
    assert.match(texto, /InBody 770/); assert.match(texto, /34\.9 L/); assert.match(texto, /0\.387/); assert.match(texto, /Tronco/); assert.doesNotMatch(texto, /Pierna derecha|Equilibrio y piernas|NaN|undefined/);
    assert.match(p.q('.cc-grid').textContent, /▼ -1\.0 kg/); assert.match(p.q('.cc-grid').textContent, /▼ -1\.5 pp/);
    const cambio = etiqueta => p.qa('.cc-dato').find(t => t.textContent.startsWith(etiqueta)).querySelector('.cc-cambio').className; assert.match(cambio('Peso'), /neutral/); assert.match(cambio('Músculo'), /good/); assert.match(cambio('Grasa corporal'), /good/);
    assert.match(texto, /Tendencia desde el 01-09-2026 \(3 mediciones\)/); const tendencia = p.qa('.cc-tendencia').map(t => t.textContent).join(); assert.match(tendencia, /▼ -2\.0 kg/); assert.match(tendencia, /▼ -2\.5 pp/); assert.equal(p.qa('.cc-tabla tbody tr').length, 3);
    assert.equal(p.qa('.cc-historial li').length, 3);
    p.clic(p.q('#ver-expediente')); await esperar(() => p.q('#client-documents'), { mensaje: 'expediente completo' }); assert.equal(p.qa('#composicion-corporal').length, 1);
  });
});

test('AN6) la estatura se guarda en el expediente, se conserva, se vacía y se valida; manda sobre la leída por el InBody', async () => {
  const c = await crear('Con Estatura', { heightCm: '165.5' }); assert.equal(Number(c.height_cm), 165.5);
  const editar = async extra => api.patch(`/api/clients/${c.id}`, { fullName: 'Con Estatura', ...extra });
  assert.equal(Number((await editar({})).datos.height_cm), 165.5);
  for (const mala of [1.65, 300, 'alta']) assert.equal((await editar({ heightCm: mala })).estado, 400, String(mala));
  await medir(c.id, '2026-10-01T17:00:00.000Z', { ...H40, heightCm: 170 }, 'InBody580'); await medir(c.id, '2026-11-01T17:00:00.000Z', H40);
  await abrir(c.id, async p => {
    assert.match(p.q('.cc-cabecera').textContent, /165\.5 cm/);
    p.window.eval(`editClient(data.clients.find(item => item.id === ${JSON.stringify(c.id)}))`); assert.equal(p.q('#edit-client-form [name="heightCm"]').value, '165.5');
    p.q('#edit-client-form [name="heightCm"]').value = '166'; p.q('#edit-client-form').requestSubmit();
    await esperar(() => p.window.eval(`data.clients.find(item => item.id === ${JSON.stringify(c.id)}).heightCm`) === 166, { mensaje: 'estatura guardada desde Editar' });
  });
  assert.equal((await editar({ heightCm: '' })).datos.height_cm, null);
  await abrir(c.id, async p => { assert.match(p.q('.cc-cabecera').textContent, /170 cm/, 'sin dato propio, la del último InBody que la traiga'); });
});

test('AN7) el portal muestra el mismo panel, sin acciones de Eileen y sin pedir el sexo', async () => {
  const c = await crear('Con Portal', { email: 'panel@prueba.test' });
  await medir(c.id, '2026-10-01T17:00:00.000Z', { ...H40, weightKg: 72, trunkLeanKg: 21.5, ecwRatio: 0.401 }, 'InBody770'); await medir(c.id, '2026-11-01T17:00:00.000Z', H40);
  const enlace = await api.post(`/api/clients/${c.id}/access-link`, {}); const acceso = await api.post(`/api/auth/access-link/${String(enlace.datos.url).split('acceso=')[1]}`, { password: 'clave-del-portal-larga' });
  const abrirPortal = async fn => { const p = await abrirPantalla({ baseApi: servidor.base, token: acceso.datos.token, ancho: 375 }); try { await esperar(() => p.q('#portal-inbody .cc-cabecera'), { mensaje: 'panel en el portal' }); await fn(p, p.q('#portal-inbody')); assert.equal(p.errores.length, 0, p.errores.join(' | ')); } finally { await p.cerrar(); } };
  await abrirPortal(async (p, panel) => {
    assert.match(panel.textContent, /70\.4 kg/); assert.match(panel.textContent, /InBody 770 · 01-10-2026/); assert.equal(panel.querySelector('[data-rango="ecwRatio"] .cc-estado').textContent, 'Elevado'); assert.equal(panel.querySelector('[data-rango="bmi"] .cc-estado').textContent, 'Normal');
    assert.equal(panel.querySelector('[data-rango="percentBodyFat"] .cc-estado'), null); assert.doesNotMatch(panel.textContent, /Falta el sexo|Agregar el sexo|Eliminar|Importar|NaN|undefined/);
  });
  await api.patch(`/api/clients/${c.id}`, { fullName: 'Con Portal', sex: 'female', birthDate: '1990-05-01', heightCm: 165 });
  await abrirPortal(async (p, panel) => { assert.match(panel.querySelector('.cc-cabecera').textContent, /Mujer · 36 años · 165 cm/); assert.equal(panel.querySelector('[data-rango="percentBodyFat"] .cc-estado').textContent, 'En rango'); });
});

test('AN8) varias mediciones del mismo día se comparan contra otro día; la tabla dice la hora', async () => {
  const c = await crear('Misma Noche', { sex: 'female' });
  await medir(c.id, '2026-11-01T15:00:00.000Z', { ...H40, weightKg: 75, skeletalMuscleMassKg: 27 });
  await medir(c.id, '2026-12-22T00:29:52.000Z', { ...H40, weightKg: 71 }); await medir(c.id, '2026-12-22T01:04:00.000Z', { ...H40, weightKg: 72 });
  await abrir(c.id, async p => {
    const texto = p.q('#composicion-corporal').textContent; assert.match(texto, /Cambios contra la medición del 01-11-2026/); assert.match(p.q('.cc-grid').textContent, /▼ -3\.0 kg/);
    assert.deepEqual(p.qa('.cc-tabla tbody th').map(th => th.textContent), ['01-11-2026', '21-12-20267:29 p. m.', '21-12-20268:04 p. m.']);
    assert.match(p.q('#progress-list').textContent, /Músculo \+1\.9 kg/);
  });
  const d = await crear('Un Solo Dia'); await medir(d.id, '2026-12-22T00:29:52.000Z', { ...H40, weightKg: 71 }); await medir(d.id, '2026-12-22T01:04:00.000Z', { ...H40, weightKg: 72 });
  await abrir(d.id, async p => { assert.match(p.q('.cc-nota').textContent, /del mismo día/); assert.equal(p.q('.cc-cambio'), null); assert.equal(p.q('.cc-tendencia'), null); assert.equal(p.qa('.cc-tabla tbody tr').length, 2); });
});

test('AN9) una estatura leída que no cuadra con el peso y el IMC no se muestra; la que cuadra, sí', async () => {
  const c = await crear('Estatura Dudosa'); const lectura = { ...H40, weightKg: 73.7, bmi: 27.4 };
  await medir(c.id, '2026-10-01T15:00:00.000Z', { ...lectura, heightCm: 164 }, 'InBody580'); await medir(c.id, '2026-11-01T15:00:00.000Z', { ...lectura, heightCm: 154.9 }, 'InBody770'); await medir(c.id, '2026-12-01T15:00:00.000Z', lectura);
  await abrir(c.id, async p => { assert.match(p.q('.cc-cabecera').textContent, /164 cm/); assert.doesNotMatch(p.q('#composicion-corporal').textContent, /15[45](\.9)? cm/); });
});

test('AN10) la frecuencia se guarda, se conserva, se vacía y se valida', async () => {
  const c = await crear('Con Frecuencia', { inbodyEveryWeeks: '4' }); assert.equal(c.inbody_every_weeks, 4);
  const editar = async extra => api.patch(`/api/clients/${c.id}`, { fullName: 'Con Frecuencia', ...extra });
  assert.equal((await editar({})).datos.inbody_every_weeks, 4); assert.equal((await editar({ inbodyEveryWeeks: 8 })).datos.inbody_every_weeks, 8);
  for (const mala of [0, 53, 1.5, 'mes']) assert.equal((await editar({ inbodyEveryWeeks: mala })).estado, 400, String(mala));
  assert.equal((await editar({ inbodyEveryWeeks: '' })).datos.inbody_every_weeks, null);
});

test('AN11) la próxima fecha sale en el análisis, la ficha, el informe y las alertas de clientes activos', async () => {
  const hace = dias => new Date(Date.now() - dias * 86400000).toISOString(); const dmy = iso => iso.split('-').reverse().join('-');
  const panama = instante => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Panama' }).format(new Date(instante));
  const nuevo = async (nombre, semanas, dias) => { const c = await crear(nombre, { inbodyEveryWeeks: semanas }); if (dias !== null) await medir(c.id, hace(dias), H40); return c; };
  const vencido = await nuevo('Frec Vencida', 4, 31); await nuevo('Frec Pronto', 4, 23); await nuevo('Frec Lejos', 4, 5); await nuevo('Frec Nunca', 4, null); const libre = await nuevo('Frec Libre', '', 400);
  const pausado = await nuevo('Frec Pausada', 4, 90); assert.equal((await api.patch(`/api/clients/${pausado.id}`, { fullName: 'Frec Pausada', status: 'inactive' })).estado, 200);
  await abrir(vencido.id, async p => {
    const alertas = p.qa('#alerts .alert-boton').map(a => a.textContent).filter(t => /^Frec /.test(t));
    assert.match(alertas[0], /Frec VencidaInBody: Venció hace 3 días/); assert.match(alertas[1], /Frec ProntoInBody: Próximo: \d\d-\d\d-\d{4}/); assert.match(alertas[2], /Frec NuncaPrimer InBody pendiente/); assert.equal(alertas.length, 3);
    assert.match(p.q('#definir-frecuencia').textContent, /Venció hace 3 días.*Cada 4 semanas/); assert.ok(p.q('#definir-frecuencia').classList.contains('vencido'));
    const esperada = panama(Date.now() - 3 * 86400000); assert.match(p.q('#definir-frecuencia').textContent, new RegExp(dmy(esperada)));
    p.clic(await esperar(() => p.q('#crear-informe'), { mensaje: 'crear informe' })); assert.equal(p.q('#informe-form [name="nextEvaluation"]').value, esperada);
    p.clic(p.qa('#alerts .alert-boton').find(a => /Frec Pronto/.test(a.textContent))); assert.match(p.q('#composicion-corporal').textContent, /Próximo: /);
    p.window.eval(`bodyCompositionView(${JSON.stringify(libre.id)})`); assert.match(p.q('#definir-frecuencia').textContent, /sin definir/); p.clic(p.q('#definir-frecuencia'));
    const select = p.q('#edit-client-form [name="inbodyEveryWeeks"]'); assert.equal(select.value, ''); select.value = '12'; p.q('#edit-client-form').requestSubmit();
    await esperar(() => /Cada 12 semanas/.test(p.q('#definir-frecuencia')?.textContent || ''), { mensaje: 'vuelve al análisis con la frecuencia' });
    p.window.eval('newClient()'); assert.equal(p.q('#client-form [name="inbodyEveryWeeks"]').options.length, 8);
  });
});
