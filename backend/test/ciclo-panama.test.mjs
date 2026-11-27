// Los ciclos de corte se cuentan por día civil de Panamá: después de las 7 p. m. no cambian de día, y una fecha DATE de Postgres (medianoche UTC) es un día civil, no un instante.
import test from 'node:test';
import assert from 'node:assert/strict';
import { diaDeNegocio, mediodiaEnPanama } from '../dist/panama-date.js';
import { routineCutoffPeriod } from '../dist/routine-cycle.js';

test('CP1) un instante después de las 7 p. m. en Panamá sigue siendo el día de Panamá', () => {
  assert.equal(diaDeNegocio(new Date('2026-11-15T01:00:00Z')), '2026-11-14');
  assert.equal(mediodiaEnPanama(new Date('2026-11-15T01:00:00Z')).toISOString().slice(0, 10), '2026-11-14');
});

test('CP2) una fecha DATE de Postgres (medianoche UTC) es su propio día civil', () => {
  assert.equal(diaDeNegocio(new Date('2026-11-15T00:00:00Z')), '2026-11-15');
});

test('CP3) fechas de texto: día civil, y un instante de texto se convierte a Panamá', () => {
  assert.equal(diaDeNegocio('2026-11-15'), '2026-11-15');
  assert.equal(diaDeNegocio('2026-11-15T00:00:00.000Z'), '2026-11-15');
  assert.equal(diaDeNegocio('2026-11-15T01:00:00.000Z'), '2026-11-14');
});

test('CP4) el día anterior al corte después de las 7 p. m. sigue en el ciclo anterior', () => {
  assert.deepEqual(routineCutoffPeriod(new Date('2026-11-15T01:00:00Z'), 15), { inicio: '2026-10-15', vence: '2026-11-15' });
});

test('CP5) el día del corte ya cuenta para el ciclo nuevo, también a medianoche', () => {
  assert.deepEqual(routineCutoffPeriod(new Date('2026-11-15T00:00:00Z'), 15), { inicio: '2026-11-15', vence: '2026-12-15' });
});
