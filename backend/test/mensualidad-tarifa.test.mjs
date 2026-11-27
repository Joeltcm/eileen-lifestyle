// Una mensualidad a mano con otro monto no cambia el precio del expediente; el primer cobro sí fija el precio si el cliente no tiene.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { CREDENCIALES, SETUP_TOKEN, cliente, levantar } from './harness.mjs';

let servidor; let api;
const ok = (result, status = 200) => { assert.equal(result.estado, status, JSON.stringify(result.datos)); return result.datos; };
const precioDe = async id => Number((await api.get('/api/clients')).datos.find(c => c.id === id).standard_price);

before(async () => {
  servidor = await levantar(); api = cliente(servidor.base);
  await api.post('/api/auth/setup', CREDENCIALES, { 'x-setup-token': SETUP_TOKEN });
  const login = await api.post('/api/auth/login', { email: CREDENCIALES.email, password: CREDENCIALES.password });
  api.usarToken(login.datos.token);
}, { timeout: 90_000 });
after(async () => { await servidor?.parar(); });

test('MT1) con precio en el expediente, una mensualidad a mano con otro monto no lo cambia', async () => {
  const cid = ok(await api.post('/api/clients', { fullName: 'Expediente con precio', billingModel: 'monthly', standardPrice: 280, cutoffDay: 28 }), 201).id;
  ok(await api.post('/api/invoices', { clientId: cid, concept: 'Mensualidad', amount: 160, dueOn: '2026-12-28' }), 201);
  assert.equal(await precioDe(cid), 280);
});

test('MT2) sin precio en el expediente, la primera mensualidad lo fija', async () => {
  const cid = ok(await api.post('/api/clients', { fullName: 'Expediente sin precio', billingModel: 'monthly', cutoffDay: 28 }), 201).id;
  ok(await api.post('/api/invoices', { clientId: cid, concept: 'Mensualidad', amount: 200, dueOn: '2026-12-28' }), 201);
  assert.equal(await precioDe(cid), 200);
});
