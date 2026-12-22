// Adaptador del CSV que exporta la app oficial de InBody para la báscula H40.
// Las unidades vienen dentro del nombre de la columna: si cambian, el
// encabezado deja de coincidir y el archivo se rechaza en vez de leerse mal.
import type { DeviceAdapter, RowResult } from './types.js';

// Columna del archivo → clave interna. Las 16 columnas de la H40: Date y
// Measurement device. más 14 métricas.
const METRICAS: Record<string, string> = {
  'Weight(kg)': 'weightKg',
  'Skeletal Muscle Mass(kg)': 'skeletalMuscleMassKg',
  'Soft Lean Mass(kg)': 'softLeanMassKg',
  'Body Fat Mass(kg)': 'bodyFatMassKg',
  'BMI(kg/m²)': 'bmi',
  'Percent Body Fat(%)': 'percentBodyFat',
  'Basal Metabolic Rate(kcal)': 'basalMetabolicRateKcal',
  'InBody Score': 'inBodyScore',
  'Waist Hip Ratio': 'waistHipRatio',
  'Visceral Fat Level(Level)': 'visceralFatLevel',
  'Upper-Lower': 'upperLowerBalanceCode',
  'Upper': 'upperBalanceCode',
  'Lower': 'lowerBalanceCode',
  'Leg Muscle Level(Level)': 'legMuscleLevel'
};
const FECHA = 'Date';
const DISPOSITIVO = 'Measurement device.';
const OBLIGATORIAS = [FECHA, DISPOSITIVO, 'Weight(kg)', 'Skeletal Muscle Mass(kg)', 'Body Fat Mass(kg)', 'Percent Body Fat(%)'];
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
  // Basta con Date y el dispositivo para reconocerlo: así, si falta una columna,
  // el mensaje dice cuál falta en lugar de decir que no es un archivo de InBody.
  detect: headers => headers.includes(FECHA) && headers.includes(DISPOSITIVO),
  missingColumns: headers => OBLIGATORIAS.filter(columna => !headers.includes(columna)),
  readRow(headers: string[], cells: string[]): RowResult {
    const celda = (columna: string) => (cells[headers.indexOf(columna)] ?? '').trim();
    const testedAt = parseFecha(celda(FECHA));
    if (!testedAt) return { ok: false, reason: `Fecha no reconocida "${celda(FECHA)}" (se esperaba aaaammddhhmmss)` };
    const dispositivo = celda(DISPOSITIVO);
    if (!/^H40$/i.test(dispositivo)) return { ok: false, reason: `Dispositivo "${dispositivo || '—'}": este formato solo es de InBody H40` };
    const values: Record<string, number> = {};
    for (const [columna, clave] of Object.entries(METRICAS)) {
      if (!headers.includes(columna)) continue;
      const texto = celda(columna);
      if (texto === '') continue;
      if (!NUMERO.test(texto)) return { ok: false, reason: `Valor no numérico en "${columna}": "${texto}"` };
      values[clave] = Number(texto);
    }
    for (const columna of OBLIGATORIAS.slice(2)) {
      const clave = METRICAS[columna];
      if (!(clave in values)) return { ok: false, reason: `Falta el valor de "${columna}"` };
    }
    return { ok: true, testedAt, deviceModel: 'H40', values, warnings: [] };
  }
};
