// Composición corporal, Fase 1: lector CSV, adaptador InBody H40 y planificador
// de importación. Son funciones puras: no tocan la base ni levantan servidor.
// Los datos son SINTÉTICOS (test/fixtures/inbody-h40-sintetico.csv): nunca una
// medición real dentro del repositorio.
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const aqui = dirname(fileURLToPath(import.meta.url));
// Las funciones puras cargan la configuración del servidor, que exige estas
// variables. No se conecta a ninguna base: son valores de relleno.
process.env.DATABASE_URL ??= 'postgres://no-usada@127.0.0.1:1/no_usada';
process.env.JWT_SECRET ??= 'secreto-de-pruebas-con-mas-de-treinta-y-dos-caracteres';
process.env.SETUP_TOKEN ??= 'token-de-pruebas-largo';
const { parseCsv } = await import('../dist/body-composition/csv.js');
const { planCsvImport, sha256Of, MAX_FILAS } = await import('../dist/body-composition/import.js');
const { findDeviceAdapter } = await import('../dist/body-composition/devices/registry.js');

const ejemplo = readFileSync(join(aqui, 'fixtures/inbody-h40-sintetico.csv'), 'utf8');
const CABECERA = ejemplo.replace(/^\uFEFF/, '').split(/\r?\n/)[0];
const FILA = '20260115100000,H40,70.4,28.9,48.7,17.1,24.3,24.3,1480,70,0.88,5,0,0,0,6';
const armar = (...filas) => `\uFEFF${CABECERA}\r\n${filas.join('\r\n')}\r\n`;
const ahora = new Date('2026-12-22T12:00:00-05:00');

describe('lector CSV', () => {
  test('quita el BOM, respeta comillas y decide el separador por la cabecera', () => {
    const t = parseCsv('\uFEFFa;b;c\r\n"uno; dos";"di""cho";3\r\n');
    assert.equal(t.delimiter, ';');
    assert.deepEqual(t.headers, ['a', 'b', 'c']);
    assert.deepEqual(t.rows, [['uno; dos', 'di"cho', '3']]);
  });

  test('el archivo de referencia tiene las 16 columnas de la H40', () => {
    const t = parseCsv(ejemplo);
    assert.equal(t.headers.length, 16);
    assert.equal(t.rows.length, 1);
    assert.equal(t.rows[0].length, 16);
  });
});

describe('adaptador InBody H40', () => {
  test('detecta el archivo y lo lee con los valores y la fecha de Panamá', () => {
    const t = parseCsv(ejemplo);
    const adaptador = findDeviceAdapter(t.headers);
    assert.equal(adaptador?.id, 'inbody-h40-csv');
    assert.deepEqual(adaptador.missingColumns(t.headers), []);
    const lectura = adaptador.readRow(t.headers, t.rows[0]);
    assert.equal(lectura.ok, true);
    assert.equal(lectura.testedAt, '2026-01-15T10:00:00-05:00');
    assert.equal(lectura.deviceModel, 'H40');
    assert.equal(Object.keys(lectura.values).length, 14);
    assert.equal(lectura.values.weightKg, 70.4);
    assert.equal(lectura.values.upperLowerBalanceCode, 0);
    assert.equal(lectura.values.legMuscleLevel, 6);
  });

  test('un CSV de otra báscula no se reconoce', () => {
    assert.equal(findDeviceAdapter(['Fecha', 'Peso']), null);
  });
});

describe('planificador: un archivo válido', () => {
  test('una medición nueva queda lista para guardarse', () => {
    const plan = planCsvImport(ejemplo, [], ahora);
    assert.equal(plan.ok, true);
    assert.equal(plan.counts.nuevas, 1);
    assert.equal(plan.items[0].estado, 'nueva');
    assert.equal(plan.items[0].testedAt, '2026-01-15T10:00:00-05:00');
    assert.equal(plan.sha256, sha256Of(ejemplo));
  });

  test('la huella es estable y cambia si cambia un byte', () => {
    assert.equal(sha256Of(ejemplo), sha256Of(ejemplo));
    assert.notEqual(sha256Of(ejemplo), sha256Of(ejemplo.replace('70.4', '70.5')));
  });
});

describe('planificador: archivos que no se pueden leer', () => {
  test('vacío, de otro formato o sin columnas: error comprensible, sin filas', () => {
    assert.match(planCsvImport('', [], ahora).error, /vacío/);
    assert.match(planCsvImport('a,b\n1,2\n', [], ahora).error, /No reconocemos/);
    const sinPeso = ejemplo.replace('Weight(kg),', 'Peso,');
    const plan = planCsvImport(sinPeso, [], ahora);
    assert.equal(plan.ok, false);
    assert.match(plan.error, /Faltan columnas.*Weight\(kg\)/);
  });

  test('sin filas o con más de MAX_FILAS', () => {
    assert.match(planCsvImport(`\uFEFF${CABECERA}\r\n`, [], ahora).error, /no contiene mediciones/);
    const muchas = Array.from({ length: MAX_FILAS + 1 }, (_, i) => FILA.replace('20260115100000', `2026${String(1 + (i % 9)).padStart(2, '0')}15100000`));
    assert.match(planCsvImport(armar(...muchas), [], ahora).error, /máximo por importación/);
  });
});

describe('planificador: filas rechazadas (no bloquean el resto)', () => {
  test('fecha inválida, futura, dispositivo ajeno, número roto y fuera de rango', () => {
    const plan = planCsvImport(armar(
      FILA.replace('20260115100000', '20261340100000'),
      FILA.replace('20260115100000', '20270101000000'),
      FILA.replace(',H40,', ',H20,').replace('20260115100000', '20260116100000'),
      FILA.replace('70.4', 'setenta').replace('20260115100000', '20260117100000'),
      FILA.replace('70.4', '900').replace('20260115100000', '20260118100000')
    ), [], ahora);
    assert.equal(plan.ok, true);
    assert.deepEqual(plan.items.map(item => item.estado), ['rechazada', 'rechazada', 'rechazada', 'rechazada', 'rechazada']);
    assert.match(plan.items[0].motivo, /Fecha no reconocida/);
    assert.match(plan.items[1].motivo, /futuro/);
    assert.match(plan.items[2].motivo, /solo es de InBody H40/);
    assert.match(plan.items[3].motivo, /no numérico/);
    assert.match(plan.items[4].motivo, /fuera de rango en weightKg/);
    assert.equal(plan.counts.rechazadas, 5);
  });
});

describe('planificador: comparación con lo que ya está guardado', () => {
  // Mismos 14 valores que la fila del archivo de referencia (sintético).
  const completa = {
    weightKg: 70.4, skeletalMuscleMassKg: 28.9, softLeanMassKg: 48.7, bodyFatMassKg: 17.1, bmi: 24.3, percentBodyFat: 24.3,
    basalMetabolicRateKcal: 1480, inBodyScore: 70, waistHipRatio: 0.88, visceralFatLevel: 5,
    upperLowerBalanceCode: 0, upperBalanceCode: 0, lowerBalanceCode: 0, legMuscleLevel: 6
  };
  const viva = (valores = {}) => ({ testedAt: '2026-01-15T15:00:00.000Z', values: { ...completa, ...valores } });

  test('la misma fecha con los mismos valores es duplicada: no agrega nada', () => {
    const plan = planCsvImport(ejemplo, [viva()], ahora);
    assert.equal(plan.items[0].estado, 'duplicada');
    assert.equal(plan.counts.duplicadas, 1);
  });

  test('la misma fecha con valores distintos es conflicto y lista qué cambió', () => {
    const plan = planCsvImport(ejemplo, [viva({ weightKg: 69.0 })], ahora);
    assert.equal(plan.items[0].estado, 'conflicto');
    assert.deepEqual(plan.items[0].diferencias, ['weightKg']);
    assert.equal(plan.counts.conflictos, 1);
  });

  test('si la medición guardada tiene menos campos, no se puede confirmar que sea la misma: conflicto', () => {
    const plan = planCsvImport(ejemplo, [{ testedAt: '2026-01-15T15:00:00.000Z', values: { weightKg: 70.4 } }], ahora);
    assert.equal(plan.items[0].estado, 'conflicto');
    assert.ok(plan.items[0].diferencias.includes('bmi'));
  });

  test('una fecha distinta es nueva aunque haya otras mediciones del cliente', () => {
    const plan = planCsvImport(ejemplo, [{ testedAt: '2025-06-01T10:00:00-05:00', values: { weightKg: 80 } }], ahora);
    assert.equal(plan.items[0].estado, 'nueva');
  });

  test('dos filas iguales dentro del mismo archivo: la segunda es duplicada', () => {
    const plan = planCsvImport(armar(FILA, FILA), [], ahora);
    assert.deepEqual(plan.items.map(item => item.estado), ['nueva', 'duplicada']);
  });

  test('filas fuera de orden se planean igual (el historial se ordena al guardar)', () => {
    const plan = planCsvImport(armar(FILA.replace('20260115100000', '20260301100000'), FILA.replace('20260115100000', '20260201100000')), [], ahora);
    assert.deepEqual(plan.items.map(item => item.estado), ['nueva', 'nueva']);
    assert.deepEqual(plan.items.map(item => item.testedAt.slice(0, 10)), ['2026-03-01', '2026-02-01']);
  });
});

describe('app de InBody en español', () => {
  const ES = 'fecha,Dispositivo de medición,Peso(kg),Masa muscular(kg),Massa magra(kg),Grasa Corporal(kg),IMC(kg/m²),Percentaje de grasa corporal(%),Tasa metabólica basal(kcal),Puntuación InBody,Relación cintura-cadera,Nivel de Grasa Visceral(Level),Superior-Inferior,Parte superior,Parte inferior,Nivel muscular de la pierna(Level)';
  const archivo = (cabecera, ...filas) => `\uFEFF${cabecera}\n${filas.join('\n')}\n`;

  test('lee exactamente lo mismo que el archivo en inglés, y reconoce como duplicada la que ya entró en inglés', () => {
    const ingles = planCsvImport(ejemplo, [], ahora).items[0]; const plan = planCsvImport(archivo(ES, FILA), [], ahora);
    assert.equal(plan.ok, true, plan.error); assert.equal(plan.deviceModel, 'H40'); assert.deepEqual(plan.items[0], ingles); assert.equal(Object.keys(plan.items[0].values).length, 14);
    assert.equal(planCsvImport(archivo(ES, FILA), [{ testedAt: ingles.testedAt, values: ingles.values }], ahora).items[0].estado, 'duplicada');
  });

  test('admite los nombres bien escritos y no confunde unidades', () => {
    const corregido = ES.replace('Massa', 'Masa').replace('Percentaje', 'Porcentaje').replace('medición', 'medicion');
    assert.equal(Object.keys(planCsvImport(archivo(corregido, FILA), [], ahora).items[0].values).length, 14);
    assert.match(planCsvImport(archivo(ES.replace('Peso(kg)', 'Peso(lb)'), FILA), [], ahora).error, /Faltan columnas.*Peso\(kg\)/);
  });

  test('una fila repetida en el archivo se guarda una vez y lo dice; con otros valores es conflicto', () => {
    const plan = planCsvImport(archivo(ES, FILA, FILA, FILA.replace('70.4', '71.4')), [], ahora);
    assert.deepEqual(plan.items.map(item => item.estado), ['nueva', 'duplicada', 'conflicto']);
    assert.match(plan.items[1].motivo, /Repetida en el archivo/); assert.match(plan.items[2].motivo, /El archivo trae otra/);
    assert.match(planCsvImport(archivo(ES, FILA.replace('28.9', 'x')), [], ahora).items[0].motivo, /Masa muscular\(kg\)/);
  });
});
