// Recordatorios push: cada consulta de candidatos tiene su lugar en la desestructuración. Con la consulta de cobros del sistema
// anterior quedaban cuatro consultas para tres nombres y la última, la de "pausa por finalizar", se perdía sin error (29-11-2026).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const ts = createRequire(import.meta.url)('typescript');
const archivo = new URL('../src/server.ts', import.meta.url).pathname;
const sf = ts.createSourceFile(archivo, fs.readFileSync(archivo, 'utf8'), ts.ScriptTarget.Latest, true);

// Cada `const [a, b] = await Promise.all([...])` del servidor, con la función que lo contiene.
function desestructuracionesConPromiseAll() {
  const encontradas = [];
  const visitar = (nodo, funcion) => {
    const nombre = ts.isFunctionDeclaration(nodo) && nodo.name ? nodo.name.text : funcion;
    if (ts.isVariableDeclaration(nodo) && ts.isArrayBindingPattern(nodo.name) && nodo.initializer && ts.isAwaitExpression(nodo.initializer)) {
      const llamada = nodo.initializer.expression;
      if (ts.isCallExpression(llamada) && llamada.expression.getText(sf) === 'Promise.all' && ts.isArrayLiteralExpression(llamada.arguments[0])) {
        encontradas.push({
          funcion: nombre, nombres: nodo.name.elements.length, consultas: llamada.arguments[0].elements.length,
          linea: sf.getLineAndCharacterOfPosition(nodo.getStart()).line + 1
        });
      }
    }
    ts.forEachChild(nodo, hijo => visitar(hijo, nombre));
  };
  visitar(sf, null);
  return encontradas;
}

const todas = desestructuracionesConPromiseAll();

test('dispatchReminders recoge sesiones, cobros y pausas: tres consultas para tres nombres', () => {
  const [recordatorios] = todas.filter(item => item.funcion === 'dispatchReminders');
  assert.ok(recordatorios, 'existe la consulta de recordatorios');
  assert.deepEqual([recordatorios.nombres, recordatorios.consultas], [3, 3]);
});

test('en ningún Promise.all del servidor sobra una consulta sin nombre', () => {
  const descuadradas = todas.filter(item => item.consultas > item.nombres);
  assert.deepEqual(descuadradas, [], 'una consulta sin nombre se ejecuta y su resultado se pierde');
});
