// El informe mensual vive en Reportes: se elige en el menú, muestra ingresos, gastos y margen del mes, y ofrece descarga CSV y PDF.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { CREDENCIALES, SETUP_TOKEN, cliente, levantar } from './harness.mjs';
import { abrirPantalla, esperar } from './ui-harness.mjs';

let server, api, token;
const ok = (result, status = 200) => { assert.equal(result.estado, status, JSON.stringify(result.datos)); return result.datos; };

before(async () => {
  server = await levantar(); api = cliente(server.base);
  token = ok(await api.post('/api/auth/setup', CREDENCIALES, { 'x-setup-token': SETUP_TOKEN }), 201).token;
  api.usarToken(token);
}, { timeout: 90000 });
after(async () => { await server?.parar(); });

test('RM1) el informe mensual responde desde la API con sus totales del mes', async () => {
  const informe = ok(await api.get('/api/finance/monthly?month=2026-08'));
  assert.ok('resumen' in informe && 'cobros' in informe && 'gastos' in informe);
  assert.equal(typeof informe.resumen.margen, 'number');
});

test('RM2) en Reportes se elige Informe mensual y se ven el resumen y los dos botones de descarga, sin errores', async () => {
  const p = await abrirPantalla({ baseApi: server.base, token, hash: '#billing', ancho: 375 });
  try {
    await esperar(() => p.evaluar('Array.isArray(data.clients) && Array.isArray(data.invoices) && typeof newBillingReports === "function"'), { mensaje: 'aplicación cargada' });
    await esperar(() => p.q('#billing .subtab[data-subtab="reportes-nuevo"]'), { mensaje: 'pestaña Reportes' });
    p.clic(p.q('#billing .subtab[data-subtab="reportes-nuevo"]'));
    await esperar(() => p.q('#new-report-kind'), { mensaje: 'selector de reportes' });
    p.cambiar(p.q('#new-report-kind'), 'monthly');
    await esperar(() => p.q('#new-report-month'), { mensaje: 'mes del informe' });
    const resumen = await esperar(() => p.q('#new-report-summary')?.textContent.includes('Margen') && p.q('#new-report-summary'), { mensaje: 'resumen del mes' });
    assert.match(resumen.textContent, /Ingresos .* Gastos .* Margen/);
    const botones = p.qa('#new-report-actions button').map(b => b.textContent);
    assert.deepEqual(botones, ['Descargar CSV', 'Descargar PDF']);
    assert.deepEqual(p.errores, [], p.errores.join('\n'));
  } finally { await p.cerrar(); }
});
