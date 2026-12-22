// Adaptador del CSV que exporta la app oficial de InBody para la báscula H40.
// Las unidades vienen dentro del nombre de la columna: si cambian, el
// encabezado deja de coincidir y el archivo se rechaza en vez de leerse mal.
import type { DeviceAdapter, RowResult } from './types.js';

// La app exporta los encabezados en el idioma del teléfono. Clave interna →
// [nombre en inglés, nombre en español, variantes]. En español se copian tal cual
// salen («Massa magra», «Percentaje»), más la forma correcta por si la corrigen.
const COLUMNAS: Record<string, string[]> = {
  testedAt: ['Date', 'fecha'],
  device: ['Measurement device.', 'Dispositivo de medición'],
  weightKg: ['Weight(kg)', 'Peso(kg)'],
  skeletalMuscleMassKg: ['Skeletal Muscle Mass(kg)', 'Masa muscular(kg)'],
  softLeanMassKg: ['Soft Lean Mass(kg)', 'Massa magra(kg)', 'Masa magra(kg)'],
  bodyFatMassKg: ['Body Fat Mass(kg)', 'Grasa Corporal(kg)'],
  bmi: ['BMI(kg/m²)', 'IMC(kg/m²)'],
  percentBodyFat: ['Percent Body Fat(%)', 'Percentaje de grasa corporal(%)', 'Porcentaje de grasa corporal(%)'],
  basalMetabolicRateKcal: ['Basal Metabolic Rate(kcal)', 'Tasa metabólica basal(kcal)'],
  inBodyScore: ['InBody Score', 'Puntuación InBody'],
  waistHipRatio: ['Waist Hip Ratio', 'Relación cintura-cadera'],
  visceralFatLevel: ['Visceral Fat Level(Level)', 'Nivel de Grasa Visceral(Level)'],
  upperLowerBalanceCode: ['Upper-Lower', 'Superior-Inferior'],
  upperBalanceCode: ['Upper', 'Parte superior'],
  lowerBalanceCode: ['Lower', 'Parte inferior'],
  legMuscleLevel: ['Leg Muscle Level(Level)', 'Nivel muscular de la pierna(Level)']
};
const METRICAS = Object.keys(COLUMNAS).filter(clave => clave !== 'testedAt' && clave !== 'device');
const METRICAS_OBLIGATORIAS = ['weightKg', 'skeletalMuscleMassKg', 'bodyFatMassKg', 'percentBodyFat'];
const normal = (texto: string) => texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const posicion = (headers: string[], clave: string) => headers.findIndex(header => COLUMNAS[clave].some(nombre => normal(nombre) === normal(header)));
const tiene = (headers: string[], clave: string) => posicion(headers, clave) >= 0;
// Los mensajes nombran la columna en el idioma del archivo.
const nombreDe = (headers: string[], clave: string) => headers[posicion(headers, clave)] ?? COLUMNAS[clave][headers.some(header => normal(header) === 'fecha') ? 1 : 0];
// Panamá no tiene horario de verano: el desfase es fijo.
const DESFASE_PANAMA = '-05:00';
const NUMERO = /^-?\d+(\.\d+)?$/;

function parseFecha(valor: string): string | null {
  const m = valor.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/);
  if (!m) return null;
  const [anio, mes, dia, hora, minuto, segundo] = m.slice(1).map(Number);
  const real = new Date(Date.UTC(anio, mes - 1, dia, hora, minuto, segundo));
  if (real.getUTCFullYear() !== anio || real.getUTCMonth() !== mes - 1 || real.getUTCDate() !== dia
    || hora > 23 || minuto > 59 || segundo > 59) return null;
  const p = (n: number) => String(n).padStart(2, '0');
  return `${anio}-${p(mes)}-${p(dia)}T${p(hora)}:${p(minuto)}:${p(segundo)}${DESFASE_PANAMA}`;
}

export const inbodyH40Csv: DeviceAdapter = {
  id: 'inbody-h40-csv',
  label: 'InBody H40',
  // Basta con la fecha y el dispositivo para reconocerlo: así, si falta una columna,
  // el mensaje dice cuál falta en lugar de decir que no es un archivo de InBody.
  detect: headers => tiene(headers, 'testedAt') && tiene(headers, 'device'),
  missingColumns: headers => METRICAS_OBLIGATORIAS.filter(clave => !tiene(headers, clave)).map(clave => nombreDe(headers, clave)),
  readRow(headers: string[], cells: string[]): RowResult {
    const celda = (clave: string) => (cells[posicion(headers, clave)] ?? '').trim();
    const testedAt = parseFecha(celda('testedAt'));
    if (!testedAt) return { ok: false, reason: `Fecha no reconocida "${celda('testedAt')}" (se esperaba aaaammddhhmmss)` };
    const dispositivo = celda('device');
    if (!/^H40$/i.test(dispositivo)) return { ok: false, reason: `Dispositivo "${dispositivo || '—'}": este formato solo es de InBody H40` };
    const values: Record<string, number> = {};
    for (const clave of METRICAS) {
      if (!tiene(headers, clave)) continue;
      const texto = celda(clave);
      if (texto === '') continue;
      if (!NUMERO.test(texto)) return { ok: false, reason: `Valor no numérico en "${nombreDe(headers, clave)}": "${texto}"` };
      values[clave] = Number(texto);
    }
    for (const clave of METRICAS_OBLIGATORIAS) {
      if (!(clave in values)) return { ok: false, reason: `Falta el valor de "${nombreDe(headers, clave)}"` };
    }
    return { ok: true, testedAt, deviceModel: 'H40', values, warnings: [] };
  }
};
