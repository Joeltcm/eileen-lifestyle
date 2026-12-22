// Composición corporal, Fase 1, en la aplicación real a 375 px: importar el CSV
// con vista previa, guardar, ver el duplicado, mandar a la papelera y restaurar.
// El archivo es SINTÉTICO (fixtures/inbody-h40-sintetico.csv).
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { CREDENCIALES, SETUP_TOKEN, cliente, levantar } from './harness.mjs';
import { abrirPantalla, esperar } from './ui-harness.mjs';

const aqui = dirname(fileURLToPath(import.meta.url));
const CSV = readFileSync(join(aqui, 'fixtures/inbody-h40-sintetico.csv'), 'utf8');

let servidor; let api; let tokenStaff; let clientId;
before(async () => {
  servidor = await levantar(); api = cliente(servidor.base);
  await api.post('/api/auth/setup', CREDENCIALES, { 'x-setup-token': SETUP_TOKEN });
  tokenStaff = (await api.post('/api/auth/login', { email: CREDENCIALES.email, password: CREDENCIALES.password })).datos.token;
  api.usarToken(tokenStaff);
  clientId = (await api.post('/api/clients', { fullName: 'Cliente de Pantalla', cutoffDay: 15 })).datos.id;
}, { timeout: 120_000 });
after(async () => { await servidor?.parar(); });

// jsdom no trae File.text() ni el selector de archivos: se entrega un archivo con el mismo contrato.
const elegirArchivo = (p, input, texto) => {
  Object.defineProperty(input, 'files', { configurable: true, value: [{ name: 'InBody-sintetico.csv', size: texto.length, text: async () => texto }] });
  input.dispatchEvent(new p.window.Event('change', { bubbles: true }));
};

test('CSV1) importar desde el expediente a 375 px: revisar, ver los estados, guardar y reconocer el duplicado', async () => {
  const p = await abrirPantalla({ baseApi: servidor.base, token: tokenStaff, hash: '#clients', ancho: 375 });
  try {
    await esperar(() => p.evaluar(`data.clients.some(client => client.id === '${clientId}')`), { mensaje: 'cliente cargado' });
    p.clic(p.q(`[data-client="${clientId}"]`));
    p.clic(await esperar(() => p.q('#open-csv-import'), { mensaje: 'botón de importar CSV' }));
    elegirArchivo(p, await esperar(() => p.q('#csv-file'), { mensaje: 'selector de archivo' }), CSV);
    await esperar(() => !p.q('#csv-preview-btn').disabled, { mensaje: 'botón de revisar activo' });
    p.q('#csv-preview-form').requestSubmit();
    const confirmar = await esperar(() => p.q('#csv-confirm'), { mensaje: 'revisión con botón de guardar' });
    assert.equal(confirmar.disabled, false);
    assert.match(confirmar.textContent, /Guardar 1 medición nueva/);
    assert.match(p.q('#csv-result').textContent, /Nuevas\s*1/);
    assert.match(p.q('#csv-result').textContent, /15-01-2026 10:00/);
    assert.match(p.q('#csv-result').textContent, /InBody H40/);
    p.clic(confirmar);
    await esperar(async () => (await api.get(`/api/clients/${clientId}/inbody`)).datos.assessments.length === 1, { mensaje: 'medición guardada en el servidor' });
    const guardada = (await api.get(`/api/clients/${clientId}/inbody`)).datos.assessments[0];
    assert.equal(guardada.source, 'csv');
    assert.equal(guardada.values.weightKg, 70.4);

    // Al guardar se abre solo el análisis, con la medición nueva.
    await esperar(() => /70\.4 kg/.test(p.q('#composicion-corporal')?.textContent || ''), { mensaje: 'análisis abierto tras guardar' });
    // Segunda vez con el mismo archivo: nada nuevo que guardar.
    p.clic(await esperar(() => p.q('#open-csv-import'), { mensaje: 'volver a importar' }));
    elegirArchivo(p, await esperar(() => p.q('#csv-file'), { mensaje: 'selector otra vez' }), CSV);
    await esperar(() => !p.q('#csv-preview-btn').disabled, { mensaje: 'botón de revisar activo' });
    p.q('#csv-preview-form').requestSubmit();
    const sinNada = await esperar(() => p.q('#csv-confirm'), { mensaje: 'segunda revisión' });
    assert.equal(sinNada.disabled, true);
    assert.match(sinNada.textContent, /No hay mediciones nuevas/);
    assert.match(p.q('#csv-result').textContent, /Duplicadas\s*1/);
    assert.equal(p.errores.length, 0, `sin errores de JavaScript: ${p.errores.join(' | ')}`);
  } finally { await p.cerrar(); }
});

test('CSV2) mandar a la papelera y restaurar desde la papelera del expediente, a 375 px', async () => {
  const p = await abrirPantalla({ baseApi: servidor.base, token: tokenStaff, hash: '#clients', ancho: 375 });
  try {
    await esperar(() => p.evaluar(`data.clients.some(client => client.id === '${clientId}')`), { mensaje: 'cliente cargado' });
    p.clic(p.q(`[data-client="${clientId}"]`));
    const eliminar = await esperar(() => p.q('[data-delete-inbody]'), { mensaje: 'botón de eliminar medición' });
    p.clic(eliminar);
    await esperar(async () => (await api.get(`/api/clients/${clientId}/inbody`)).datos.assessments.length === 0, { mensaje: 'medición fuera del historial' });
    p.clic(await esperar(() => p.q('#open-inbody-trash'), { mensaje: 'botón de papelera' }));
    const restaurar = await esperar(() => p.q('[data-restore-inbody]'), { mensaje: 'medición en la papelera' });
    p.clic(restaurar);
    await esperar(async () => (await api.get(`/api/clients/${clientId}/inbody`)).datos.assessments.length === 1, { mensaje: 'medición restaurada' });
    assert.equal(p.errores.length, 0, `sin errores de JavaScript: ${p.errores.join(' | ')}`);
  } finally { await p.cerrar(); }
});
