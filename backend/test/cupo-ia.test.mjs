// El cupo diario de IA (30 por día) solo se gasta cuando el modelo entrega una propuesta:
// un cliente inexistente o una rutina que no existe liberan la reserva y no cuentan.
// Ninguna de estas peticiones llega a llamar a DeepSeek (se cortan antes).
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

process.env.DEEPSEEK_API_KEY = 'clave-de-prueba-sin-uso';
const { CREDENCIALES, SETUP_TOKEN, cliente, levantar } = await import('./harness.mjs');

let server, api;
before(async () => {
  server = await levantar(); api = cliente(server.base);
  const setup = await api.post('/api/auth/setup', CREDENCIALES, { 'x-setup-token': SETUP_TOKEN });
  assert.equal(setup.estado, 201, JSON.stringify(setup.datos));
  api.usarToken(setup.datos.token);
}, { timeout: 90000 });
after(async () => { await server?.parar(); });

test('IA1) 31 peticiones fallidas antes de llamar al modelo no agotan el cupo de 30', async () => {
  const cuerpo = { description: 'Rutina de fuerza para tren inferior', clientId: randomUUID() };
  for (let intento = 1; intento <= 31; intento += 1) {
    const r = await api.post('/api/routines/suggest', cuerpo);
    assert.notEqual(r.estado, 429, `el intento ${intento} gastó cupo: ${JSON.stringify(r.datos)}`);
    assert.ok([404, 409].includes(r.estado), `intento ${intento}: ${r.estado} ${JSON.stringify(r.datos)}`);
  }
});

test('IA2) modificar una rutina inexistente tampoco gasta cupo', async () => {
  for (let intento = 1; intento <= 31; intento += 1) {
    const r = await api.post(`/api/routines/${randomUUID()}/modify`, { instruction: 'Cambia las sentadillas por zancadas' });
    assert.equal(r.estado, 404, `intento ${intento}: ${r.estado} ${JSON.stringify(r.datos)}\n${server.salida().slice(-1500)}`);
  }
});
