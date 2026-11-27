// Crear una mensualidad a mano cuando el cliente ya tiene una del mismo mes pide confirmación; con confirmDuplicate se crea.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { CREDENCIALES, SETUP_TOKEN, cliente, levantar } from './harness.mjs';

let servidor; let api;
const ok = (result, status = 200) => { assert.equal(result.estado, status, JSON.stringify(result.datos)); return result.datos; };

before(async () => {
  servidor = await levantar();
  api = cliente(servidor.base);
  await api.post('/api/auth/setup', CREDENCIALES, { 'x-setup-token': SETUP_TOKEN });
  const login = await api.post('/api/auth/login', { email: CREDENCIALES.email, password: CREDENCIALES.password });
  api.usarToken(login.datos.token);
}, { timeout: 90_000 });
after(async () => { await servidor?.parar(); });

const nuevoCliente = async nombre => (await api.post('/api/clients', { fullName: nombre, cutoffDay: 28 })).datos.id;

test('MD1) una mensualidad a mano en el mismo mes que otra pide confirmación y, confirmada, se crea', async () => {
  const cid = await nuevoCliente('Ricardo duplicado');
  ok(await api.post('/api/invoices', { clientId: cid, concept: 'Mensualidad', amount: 320, dueOn: '2026-12-28' }), 201);
  const bloqueada = await api.post('/api/invoices', { clientId: cid, concept: 'Mensualidad', amount: 160, dueOn: '2026-12-28' });
  assert.equal(bloqueada.estado, 409);
  assert.equal(bloqueada.datos.code, 'duplicate_monthly');
  assert.equal(bloqueada.datos.conflicts.length, 1);
  assert.equal(Number(bloqueada.datos.conflicts[0].amount), 320);
  ok(await api.post('/api/invoices', { clientId: cid, concept: 'Mensualidad', amount: 160, dueOn: '2026-12-28', confirmDuplicate: true }), 201);
});

test('MD2) un concepto que no es mensualidad no pide confirmación', async () => {
  const cid = await nuevoCliente('Clases extra');
  ok(await api.post('/api/invoices', { clientId: cid, concept: 'Mensualidad', amount: 320, dueOn: '2026-12-28' }), 201);
  ok(await api.post('/api/invoices', { clientId: cid, concept: 'Clases extra', amount: 25, dueOn: '2026-12-28' }), 201);
});

test('MD3) un cobro anulado no bloquea', async () => {
  const cid = await nuevoCliente('Anulado');
  const primera = ok(await api.post('/api/invoices', { clientId: cid, concept: 'Mensualidad', amount: 320, dueOn: '2026-12-28' }), 201);
  ok(await api.delete(`/api/invoices/${primera.id}`), 200);
  ok(await api.post('/api/invoices', { clientId: cid, concept: 'Mensualidad', amount: 320, dueOn: '2026-12-28' }), 201);
});

test('MD4) otro mes o de otro cliente no bloquean', async () => {
  const cid = await nuevoCliente('Otro mes');
  const otro = await nuevoCliente('Otro cliente');
  ok(await api.post('/api/invoices', { clientId: cid, concept: 'Mensualidad', amount: 320, dueOn: '2026-12-28' }), 201);
  ok(await api.post('/api/invoices', { clientId: cid, concept: 'Mensualidad', amount: 320, dueOn: '2027-01-28' }), 201);
  ok(await api.post('/api/invoices', { clientId: otro, concept: 'Mensualidad', amount: 320, dueOn: '2026-12-28' }), 201);
});

test('MD5) la ruta de paquetes mensuales también pide confirmación', async () => {
  const cid = await nuevoCliente('Paquete mensual');
  ok(await api.post('/api/invoices', { clientId: cid, concept: 'Mensualidad', amount: 320, dueOn: '2026-12-28' }), 201);
  const bloqueado = await api.post('/api/packages', { clientId: cid, totalSessions: 8, amount: 320, kind: 'monthly', dueOn: '2026-12-28' });
  assert.equal(bloqueado.estado, 409);
  assert.equal(bloqueado.datos.code, 'duplicate_monthly');
  ok(await api.post('/api/packages', { clientId: cid, totalSessions: 8, amount: 320, kind: 'monthly', dueOn: '2026-12-28', confirmDuplicate: true }), 201);
});
