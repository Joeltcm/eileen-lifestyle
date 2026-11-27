// La pantalla vieja de Cobros se retiró. Las pestañas de Finanzas siguen abriendo sin errores, a 375 px, y el filtro de Planes funciona.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { CREDENCIALES, SETUP_TOKEN, cliente, levantar } from './harness.mjs';
import { abrirPantalla, esperar } from './ui-harness.mjs';

let server, api, token;
const ok = (result, status = 200) => { assert.equal(result.estado, status, JSON.stringify(result.datos)); return result.datos; };
const PESTANAS = ['facturas-nuevo', 'cobros-nuevo', 'proximas', 'reportes-nuevo', 'archivo', 'finanzas', 'planes', 'gastos'];

before(async () => {
  server = await levantar(); api = cliente(server.base);
  token = ok(await api.post('/api/auth/setup', CREDENCIALES, { 'x-setup-token': SETUP_TOKEN }), 201).token;
  api.usarToken(token);
}, { timeout: 90000 });
after(async () => { await server?.parar(); });

test('CR1) el panel viejo ya no existe: ni su bloque ni sus botones', async () => {
  const p = await abrirPantalla({ baseApi: server.base, token, hash: '#billing', ancho: 375 });
  try {
    await esperar(() => p.evaluar('typeof renderPlans === "function"'), { mensaje: 'aplicación cargada' });
    assert.equal(p.q('#subpanel-cobros'), null, 'no queda el panel viejo');
    assert.equal(p.q('[data-action="account-statement"]'), null, 'no quedan botones de reportes viejos');
    assert.deepEqual(p.errores, [], p.errores.join('\n'));
  } finally { await p.cerrar(); }
});

test('CR2) cada pestaña de Finanzas abre sin errores a 375 px', async () => {
  const p = await abrirPantalla({ baseApi: server.base, token, hash: '#billing', ancho: 375 });
  try {
    await esperar(() => p.evaluar('Array.isArray(data.clients) && Array.isArray(data.invoices)'), { mensaje: 'datos cargados' });
    for (const pestana of PESTANAS) {
      p.clic(p.q(`#billing .subtab[data-subtab="${pestana}"]`));
      await esperar(() => p.q(`#subpanel-${pestana}`)?.classList.contains('active'), { mensaje: `pestaña ${pestana}` });
    }
    assert.deepEqual(p.errores, [], p.errores.join('\n'));
  } finally { await p.cerrar(); }
});

test('CR3) el filtro de zona de Planes vuelve a pintar el catálogo sin errores', async () => {
  const p = await abrirPantalla({ baseApi: server.base, token, hash: '#billing', ancho: 375 });
  try {
    await esperar(() => p.evaluar('typeof renderPlans === "function"'), { mensaje: 'aplicación cargada' });
    p.clic(p.q('#billing .subtab[data-subtab="planes"]'));
    await esperar(() => p.q('#plan-zone-filter'), { mensaje: 'filtro de zona' });
    p.cambiar(p.q('#plan-zone-filter'), '');
    assert.ok(p.q('#plan-grid'), 'el catálogo de planes sigue en pantalla');
    assert.deepEqual(p.errores, [], p.errores.join('\n'));
  } finally { await p.cerrar(); }
});
