// Composición corporal, Fase 1 contra el servidor real: vista previa sin
// guardar, confirmación con huella, duplicados, conflictos que no se
// sobrescriben, papelera, restauración y separación entre expedientes y
// dueños. Datos SINTÉTICOS (fixtures/inbody-h40-sintetico.csv).
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import bcrypt from 'bcryptjs';
import { createHash } from 'node:crypto';
import postgres from 'postgres';
import { CREDENCIALES, SETUP_TOKEN, cliente, levantar } from './harness.mjs';

const aqui = dirname(fileURLToPath(import.meta.url));
const EJEMPLO = readFileSync(join(aqui, 'fixtures/inbody-h40-sintetico.csv'), 'utf8');
const CABECERA = EJEMPLO.replace(/^\uFEFF/, '').split(/\r?\n/)[0];
const FILA = '20260115100000,H40,70.4,28.9,48.7,17.1,24.3,24.3,1480,70,0.88,5,0,0,0,6';
const csvCon = (...filas) => `\uFEFF${CABECERA}\r\n${filas.join('\r\n')}\r\n`;
// Misma huella que usa el servidor (sha256 del texto UTF-8), calculada aquí sin cargar la app.
const sha = async csv => createHash('sha256').update(csv, 'utf8').digest('hex');

let servidor; let api; let otra; let db; let entrenadora; let otroDueño;
const ok = (r, estado = 201) => { assert.equal(r.estado, estado, JSON.stringify(r.datos)); return r.datos; };
const nuevoCliente = async (nombre, a = api) => ok(await a.post('/api/clients', { fullName: nombre, cutoffDay: 15 })).id;
const vista = (clientId, csv, nombre = 'InBody-sintetico.csv', a = api) => a.post(`/api/clients/${clientId}/body-composition/import/preview`, { fileName: nombre, csv });
const confirmar = async (clientId, csv, a = api) => a.post(`/api/clients/${clientId}/body-composition/import/confirm`, { fileName: 'InBody-sintetico.csv', csv, sha256: await sha(csv) });
const historial = async (clientId, a = api) => ok(await a.get(`/api/clients/${clientId}/inbody`), 200).assessments;

before(async () => {
  servidor = await levantar();
  process.env.DATABASE_URL = servidor.databaseUrl;
  api = cliente(servidor.base);
  db = postgres(servidor.databaseUrl, { onnotice: () => {}, max: 2 });
  entrenadora = ok(await api.post('/api/auth/setup', CREDENCIALES, { 'x-setup-token': SETUP_TOKEN }), 201);
  api.usarToken((await api.post('/api/auth/login', { email: CREDENCIALES.email, password: CREDENCIALES.password })).datos.token);
  // Un segundo entrenador real, para probar que no ve el expediente del primero.
  const hash = await bcrypt.hash('otra-contrasena-de-prueba', 10);
  [otroDueño] = await db`INSERT INTO users (email, password_hash, full_name, role) VALUES ('otro@prueba.test', ${hash}, 'Otra de Prueba', 'trainer') RETURNING id`;
  otra = cliente(servidor.base);
  otra.usarToken((await otra.post('/api/auth/login', { email: 'otro@prueba.test', password: 'otra-contrasena-de-prueba' })).datos.token);
}, { timeout: 90_000 });

after(async () => { await db?.end({ timeout: 1 }).catch(() => {}); await servidor?.parar(); });

describe('importar CSV de InBody H40', () => {
  test('CI1) la vista previa muestra lo que pasaría y no guarda nada', async () => {
    const c = await nuevoCliente('Cliente Previa');
    const previa = ok(await vista(c, EJEMPLO), 200);
    assert.equal(previa.deviceModel, 'H40');
    assert.equal(previa.counts.nuevas, 1);
    assert.equal(previa.items[0].testedAt, '2026-01-15T10:00:00-05:00');
    assert.equal((await historial(c)).length, 0, 'la vista previa no debe guardar');
  });

  test('CI2) confirmar con una huella que no coincide no guarda nada', async () => {
    const c = await nuevoCliente('Cliente Huella');
    const r = await api.post(`/api/clients/${c}/body-composition/import/confirm`, { fileName: 'x.csv', csv: EJEMPLO, sha256: 'a'.repeat(64) });
    assert.equal(r.estado, 409);
    assert.equal((await historial(c)).length, 0);
  });

  test('CI3) confirmar guarda la medición con los valores del CSV y la fecha de Panamá', async () => {
    const c = await nuevoCliente('Cliente Confirma');
    const r = ok(await confirmar(c, EJEMPLO));
    assert.equal(r.guardadas, 1);
    const [m] = await historial(c);
    assert.equal(m.source, 'csv');
    assert.equal(m.device_model, 'H40');
    assert.equal(new Date(m.tested_at).toISOString(), '2026-01-15T15:00:00.000Z');
    assert.equal(m.values.weightKg, 70.4);
    assert.equal(m.values.legMuscleLevel, 6);
    assert.equal(Object.keys(m.values).length, 14);
    assert.equal(m.extraction_status, 'ready');
  });

  test('CI4) el mismo archivo otra vez no agrega nada: queda como duplicado', async () => {
    const c = await nuevoCliente('Cliente Duplicado');
    ok(await confirmar(c, EJEMPLO));
    const previa = ok(await vista(c, EJEMPLO), 200);
    assert.equal(previa.counts.duplicadas, 1);
    assert.equal(previa.counts.nuevas, 0);
    const r = ok(await confirmar(c, EJEMPLO));
    assert.equal(r.guardadas, 0);
    assert.equal((await historial(c)).length, 1);
  });

  test('CI5) una fecha con valores distintos es conflicto y NO se sobrescribe', async () => {
    const c = await nuevoCliente('Cliente Conflicto');
    ok(await confirmar(c, EJEMPLO));
    const distinto = EJEMPLO.replace('70.4', '69.0');
    const previa = ok(await vista(c, distinto), 200);
    assert.equal(previa.counts.conflictos, 1);
    assert.deepEqual(previa.items[0].diferencias, ['weightKg']);
    ok(await confirmar(c, distinto));
    const [m] = await historial(c);
    assert.equal(m.values.weightKg, 70.4, 'la medición confirmada no cambia');
  });

  test('CI6) archivo inválido: error comprensible y ninguna fila guardada', async () => {
    const c = await nuevoCliente('Cliente Inválido');
    const r = await vista(c, 'fecha,peso\n2026,70\n');
    assert.equal(r.estado, 422);
    assert.match(r.datos.error, /No reconocemos/);
    assert.equal((await historial(c)).length, 0);
  });

  test('CI7) dos expedientes con la misma fecha quedan separados', async () => {
    const a = await nuevoCliente('Cliente Uno');
    const b = await nuevoCliente('Cliente Dos');
    ok(await confirmar(a, EJEMPLO));
    const previaB = ok(await vista(b, EJEMPLO), 200);
    assert.equal(previaB.counts.nuevas, 1, 'la medición de otro cliente no cuenta como duplicado');
    ok(await confirmar(b, EJEMPLO));
    assert.equal((await historial(a)).length, 1);
    assert.equal((await historial(b)).length, 1);
  });

  test('CI8) otro entrenador no puede importar ni ver el expediente ajeno', async () => {
    const c = await nuevoCliente('Cliente Ajeno');
    assert.equal((await vista(c, EJEMPLO, 'x.csv', otra)).estado, 404);
    assert.equal((await confirmar(c, EJEMPLO, otra)).estado, 404);
    assert.equal((await otra.get(`/api/clients/${c}/inbody`)).estado, 404);
    assert.equal((await otra.get(`/api/clients/${c}/body-composition/trash`)).estado, 404);
  });
});

describe('papelera y restauración', () => {
  test('CI9) eliminar pasa a la papelera; restaurar la devuelve al historial', async () => {
    const c = await nuevoCliente('Cliente Papelera');
    ok(await confirmar(c, EJEMPLO));
    const [m] = await historial(c);
    ok(await api.delete(`/api/inbody/${m.id}`), 200);
    assert.equal((await historial(c)).length, 0, 'sale del historial');
    const papelera = ok(await api.get(`/api/clients/${c}/body-composition/trash`), 200);
    assert.equal(papelera.assessments.length, 1);
    ok(await api.post(`/api/inbody/${m.id}/restore`, {}), 200);
    assert.equal((await historial(c)).length, 1, 'vuelve al historial');
  });

  test('CI10) una fecha borrada se puede volver a importar; restaurar la anterior ya no cabe', async () => {
    const c = await nuevoCliente('Cliente Reimporta');
    ok(await confirmar(c, EJEMPLO));
    const [viejo] = await historial(c);
    ok(await api.delete(`/api/inbody/${viejo.id}`), 200);
    ok(await confirmar(c, EJEMPLO.replace('70.4', '71.0')));
    const r = await api.post(`/api/inbody/${viejo.id}/restore`, {});
    assert.equal(r.estado, 409, 'no puede haber dos mediciones vivas en la misma fecha');
    assert.match(r.datos.error, /Ya hay una medición vigente/);
  });
});
