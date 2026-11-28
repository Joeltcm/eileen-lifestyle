// Una sola función para mostrar fechas (dd-mm-aaaa) en la API, los CSV y los PDF.
// Antes había 9 copias; la de los PDF pasaba las columnas DATE por la zona de Panamá
// y las corría un día (medianoche UTC = 19:00 del día anterior en Panamá).
import test from 'node:test';
import assert from 'node:assert/strict';
import { fechaDmy } from '../dist/panama-date.js';

test('FD1) aaaa-mm-dd se reordena tal cual', () => {
  assert.equal(fechaDmy('2026-11-30'), '30-11-2026');
  assert.equal(fechaDmy('2026-11-30T00:00:00.000Z'), '30-11-2026');
});

test('FD2) una columna DATE (Date a medianoche UTC) no se corre un día', () => {
  assert.equal(fechaDmy(new Date('2026-09-24T00:00:00Z')), '24-09-2026');
});

test('FD3) un instante se lleva al día de Panamá', () => {
  assert.equal(fechaDmy('2026-11-28T02:30:00Z'), '27-11-2026');
  assert.equal(fechaDmy(new Date('2026-11-28T02:30:00Z')), '27-11-2026');
  assert.equal(fechaDmy('Thu Sep 24 2026 00:00:00 GMT-0500'), '24-09-2026');
});

test('FD4) vacío o ilegible devuelve el marcador', () => {
  assert.equal(fechaDmy(null), '-');
  assert.equal(fechaDmy(''), '-');
  assert.equal(fechaDmy('sin fecha'), '-');
  assert.equal(fechaDmy(undefined, ''), '');
});
