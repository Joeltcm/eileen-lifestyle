// Planificación de una importación CSV: decide, fila por fila, qué pasaría
// al guardar. NO escribe nada: la misma función sirve para la vista previa y
// para confirmar, y al confirmar se vuelve a calcular dentro de la transacción.
//
// Estados:
//  - nueva:      no hay medición viva en esa fecha → se guarda.
//  - duplicada:  ya existe con los mismos valores → se omite.
//  - conflicto:  ya existe esa fecha con valores distintos → NUNCA se
//                sobrescribe; se muestra para que Eileen decida.
//  - rechazada:  el dato no es válido (fecha, número, rango, dispositivo).
import { createHash } from 'node:crypto';
import { ranges, validateInBodyValues } from '../inbody-analysis.js';
import { parseCsv } from './csv.js';
import { findDeviceAdapter } from './devices/registry.js';

export const MAX_FILAS = 500;
const TOLERANCIA = 0.0005;
const HOLGURA_FUTURO_MS = 24 * 60 * 60 * 1000;

export type EstadoFila = 'nueva' | 'duplicada' | 'conflicto' | 'rechazada';
export type ExistingMeasurement = { testedAt: Date | string; values: Record<string, unknown> };
export type PlannedItem = {
  fila: number;
  estado: EstadoFila;
  testedAt: string | null;
  values: Record<string, number>;
  motivo: string | null;
  diferencias: string[];
  avisos: string[];
};
export type ImportCounts = { total: number; nuevas: number; duplicadas: number; conflictos: number; rechazadas: number };
export type ImportPlan =
  | { ok: true; sha256: string; deviceId: string; deviceLabel: string; deviceModel: string | null; items: PlannedItem[]; counts: ImportCounts }
  | { ok: false; sha256: string; error: string };

export const sha256Of = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

function diferencias(a: Record<string, number>, b: Record<string, number>): string[] {
  const claves = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...claves].filter(clave => {
    if (!(clave in a) || !(clave in b)) return true;
    return Math.abs(Number(a[clave]) - Number(b[clave])) > TOLERANCIA;
  }).sort();
}

export function planCsvImport(csvText: string, existing: ExistingMeasurement[], now = new Date()): ImportPlan {
  const sha256 = sha256Of(csvText);
  const tabla = parseCsv(csvText);
  if (!tabla.headers.length || !tabla.headers.some(Boolean)) return { ok: false, sha256, error: 'El archivo está vacío.' };
  const adapter = findDeviceAdapter(tabla.headers);
  if (!adapter) {
    return { ok: false, sha256, error: 'No reconocemos este archivo como exportación de InBody H40. Usa el CSV de la app oficial de InBody.' };
  }
  const faltan = adapter.missingColumns(tabla.headers);
  if (faltan.length) return { ok: false, sha256, error: `Faltan columnas en el archivo: ${faltan.join(', ')}.` };
  if (!tabla.rows.length) return { ok: false, sha256, error: 'El archivo no contiene mediciones.' };
  if (tabla.rows.length > MAX_FILAS) return { ok: false, sha256, error: `El archivo tiene ${tabla.rows.length} filas; el máximo por importación es ${MAX_FILAS}.` };

  const vivas = new Map<number, Record<string, number>>();
  for (const medicion of existing) {
    const instante = new Date(medicion.testedAt).getTime();
    const valores = Object.fromEntries(Object.entries(medicion.values).map(([clave, valor]) => [clave, Number(valor)]));
    vivas.set(instante, valores);
  }
  const aceptadasEnArchivo = new Map<number, Record<string, number>>();
  const limite = now.getTime() + HOLGURA_FUTURO_MS;
  const items: PlannedItem[] = [];
  let deviceModel: string | null = null;

  tabla.rows.forEach((cells, indice) => {
    const fila = indice + 1;
    const base = { fila, testedAt: null as string | null, values: {} as Record<string, number>, diferencias: [] as string[], avisos: [] as string[] };
    const lectura = adapter.readRow(tabla.headers, cells);
    if (!lectura.ok) { items.push({ ...base, estado: 'rechazada', motivo: lectura.reason }); return; }
    deviceModel ??= lectura.deviceModel;
    const instante = new Date(lectura.testedAt).getTime();
    if (Number.isNaN(instante)) { items.push({ ...base, estado: 'rechazada', motivo: 'Fecha inválida' }); return; }
    if (instante > limite) { items.push({ ...base, testedAt: lectura.testedAt, estado: 'rechazada', motivo: 'La fecha está en el futuro' }); return; }
    const fueraDeRango = Object.entries(lectura.values).find(([clave, valor]) => {
      const rango = ranges[clave as keyof typeof ranges];
      return rango ? valor < rango[0] || valor > rango[1] : false;
    });
    if (fueraDeRango) {
      items.push({ ...base, testedAt: lectura.testedAt, estado: 'rechazada', motivo: `Valor fuera de rango en ${fueraDeRango[0]}: ${fueraDeRango[1]}` });
      return;
    }
    const avisos = [...lectura.warnings, ...validateInBodyValues(lectura.values as Parameters<typeof validateInBodyValues>[0])];
    const datos = { ...base, testedAt: lectura.testedAt, values: lectura.values, avisos };
    const previa = aceptadasEnArchivo.get(instante) ?? vivas.get(instante);
    if (!previa) {
      aceptadasEnArchivo.set(instante, lectura.values);
      items.push({ ...datos, estado: 'nueva', motivo: null });
      return;
    }
    const repetida = aceptadasEnArchivo.has(instante);
    const difiere = diferencias(lectura.values, previa);
    if (difiere.length === 0) { items.push({ ...datos, estado: 'duplicada', motivo: repetida ? 'Repetida en el archivo: se guarda una sola vez' : 'Ya está en el expediente con los mismos valores' }); return; }
    items.push({ ...datos, estado: 'conflicto', diferencias: difiere, motivo: repetida ? 'El archivo trae otra medición con la misma fecha y valores distintos; se toma la primera' : 'Ya hay una medición en esa fecha con valores distintos; no se sobrescribe' });
  });

  const contar = (estado: EstadoFila) => items.filter(item => item.estado === estado).length;
  return {
    ok: true, sha256, deviceId: adapter.id, deviceLabel: adapter.label,
    deviceModel,
    items,
    counts: { total: items.length, nuevas: contar('nueva'), duplicadas: contar('duplicada'), conflictos: contar('conflicto'), rechazadas: contar('rechazada') }
  };
}
