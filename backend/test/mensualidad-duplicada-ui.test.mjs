// Pantalla a 375 px: crear una mensualidad que ya existe en el mes muestra el aviso con el cobro existente y, al confirmar, la crea.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { CREDENCIALES, SETUP_TOKEN, cliente, levantar } from './harness.mjs';
import { abrirPantalla, esperar } from './ui-harness.mjs';

let server, api, token, cid;
const ok = (result, status = 200) => { assert.equal(result.estado, status, JSON.stringify(result.datos)); return result.datos; };

before(async () => {
  server = await levantar(); api = cliente(server.base);
  token = ok(await api.post('/api/auth/setup', CREDENCIALES, { 'x-setup-token': SETUP_TOKEN }), 201).token;
  api.usarToken(token);
  cid = ok(await api.post('/api/clients', { fullName: 'Ricardo aviso', cutoffDay: 28 }), 201).id;
  ok(await api.post('/api/invoices', { clientId: cid, concept: 'Mensualidad', amount: 320, dueOn: '2026-12-28' }), 201);
}, { timeout: 90000 });
after(async () => { await server?.parar(); });

test('MD-UI1) crear una mensualidad repetida muestra el cobro existente y, al confirmar, la crea', async () => {
  const antes = ok(await api.get('/api/invoices')).length;
  const p = await abrirPantalla({ baseApi: server.base, token, hash: '#billing', ancho: 375 });
  try {
    await esperar(() => p.evaluar('Array.isArray(data.clients) && data.clients.length > 0'), { mensaje: 'clientes cargados' });
    p.evaluar(`newInvoice(); (() => {
      const f = document.getElementById('invoice-form');
      document.getElementById('invoice-client').value = ${JSON.stringify(cid)};
      document.getElementById('invoice-concept').value = 'Mensualidad';
      f.querySelector('[name="amount"]').value = '160';
      f.querySelector('[name="due"]').value = '2026-12-28';
      f.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    })()`);
    const dialogo = await esperar(() => p.document.querySelector('dialog.routine-repeat-host'), { mensaje: 'aviso de mensualidad repetida' });
    assert.match(dialogo.textContent, /Ya hay una mensualidad este mes/);
    assert.match(dialogo.textContent, /Mensualidad/);
    assert.match(dialogo.textContent, /320/);
    p.clic(dialogo.querySelector('[data-duplicate-confirm]'));
    await esperar(async () => (await api.get('/api/invoices')).datos.length > antes, { mensaje: 'cobro creado tras confirmar' });
    assert.deepEqual(p.errores, [], p.errores.join('\n'));
  } finally { await p.cerrar(); }
});
