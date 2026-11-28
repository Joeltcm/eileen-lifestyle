// Dinero en un solo módulo: centavos exactos, saldo que nunca baja de cero y un solo formato de moneda.
import test from 'node:test';
import assert from 'node:assert/strict';
import { centavos, desdeCentavos, dinero, redondearDinero, saldoPendiente } from '../dist/dinero.js';

test('DIN1) suma y resta en centavos sin errores de coma flotante', () => {
  assert.equal(centavos(0.1) + centavos(0.2), 30);
  assert.equal(desdeCentavos(centavos(0.1) + centavos(0.2)), 0.3);
  assert.equal(centavos('280.00'), 28000);
  assert.equal(centavos(null), 0);
});

test('DIN2) el saldo pendiente nunca es negativo (un sobrepago deja saldo cero)', () => {
  assert.equal(saldoPendiente(280, 100), 180);
  assert.equal(saldoPendiente('280.00', '300.00'), 0);
  assert.equal(saldoPendiente(0.3, 0.1), 0.2);
});

test('DIN3) redondea a centavos y formatea con separador de miles', () => {
  assert.equal(redondearDinero(46.666), 46.67);
  assert.equal(dinero(1234), '$1,234.00');
  assert.equal(dinero('280'), '$280.00');
  assert.equal(dinero(undefined), '$0.00');
});
