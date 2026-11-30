import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveBillingEngine } from '../dist/billing-engine.js';

test('por defecto el generador de facturas escribe', () => {
  const e = resolveBillingEngine();
  assert.equal(e.state, 'new');
  assert.deepEqual([e.newWrites, e.newComputes], [true, true]);
});

test('maintenance: no escribe, con o sin cálculo', () => {
  const off = resolveBillingEngine({ next: 'off' });
  assert.equal(off.state, 'maintenance');
  assert.deepEqual([off.newWrites, off.newComputes], [false, false]);
  const sombra = resolveBillingEngine({ next: 'shadow' });
  assert.equal(sombra.state, 'maintenance');
  assert.deepEqual([sombra.newWrites, sombra.newComputes], [false, true]);
});

test('un valor desconocido no apaga la facturación', () => {
  assert.equal(resolveBillingEngine({ next: 'basura' }).state, 'new');
});

test('ya no existe el estado del sistema anterior', () => {
  for (const next of ['off', 'shadow', 'on', undefined]) {
    const e = resolveBillingEngine({ next });
    assert.ok(['new', 'maintenance'].includes(e.state), String(next));
    assert.equal('legacyWrites' in e, false);
  }
});
