// Cómo se nombra y se lee cada métrica en el informe PDF. La pantalla (app.js)
// tiene las mismas tablas porque no comparte módulos con el servidor:
// composicion-informes.test.mjs comprueba que sean idénticas.
export type Values = Record<string, unknown>;
export type Sex = 'female' | 'male' | null;

// clave: [etiqueta, unidad, decimales]
export const metrics: Record<string, [string, string, number]> = {
  weightKg: ['Peso', ' kg', 1], skeletalMuscleMassKg: ['Músculo esquelético', ' kg', 1], percentBodyFat: ['Grasa corporal', '%', 1], bodyFatMassKg: ['Masa grasa', ' kg', 1],
  inBodyScore: ['InBody Score', '', 0], bmi: ['IMC', '', 1], visceralFatLevel: ['Nivel de grasa visceral', '', 0], waistHipRatio: ['Cintura-cadera', '', 2],
  upperBalanceCode: ['Equilibrio superior', '', 0], lowerBalanceCode: ['Equilibrio inferior', '', 0], upperLowerBalanceCode: ['Equilibrio superior-inferior', '', 0], legMuscleLevel: ['Músculo de piernas', '', 0],
  softLeanMassKg: ['Masa magra blanda', ' kg', 1], fatFreeMassKg: ['Masa libre de grasa', ' kg', 1], basalMetabolicRateKcal: ['Metabolismo basal', ' kcal', 0], recommendedCaloriesKcal: ['Calorías recomendadas', ' kcal', 0],
  totalBodyWaterL: ['Agua corporal total', ' L', 1], intracellularWaterL: ['Agua intracelular', ' L', 1], extracellularWaterL: ['Agua extracelular', ' L', 1], ecwRatio: ['Ratio ECW', '', 3],
  proteinKg: ['Proteína', ' kg', 1], mineralsKg: ['Minerales', ' kg', 2], boneMineralContentKg: ['Masa mineral ósea', ' kg', 2], visceralFatAreaCm2: ['Área de grasa visceral', ' cm²', 1],
  phaseAngleDeg: ['Ángulo de fase', '°', 1], waistCircumferenceCm: ['Cintura', ' cm', 1], heightCm: ['Estatura', ' cm', 0],
  targetWeightKg: ['Peso objetivo', ' kg', 1], weightControlKg: ['Control de peso', ' kg', 1], fatControlKg: ['Control de grasa', ' kg', 1], muscleControlKg: ['Control muscular', ' kg', 1]
};
export const extraKeys = ['softLeanMassKg', 'fatFreeMassKg', 'basalMetabolicRateKcal', 'recommendedCaloriesKcal', 'totalBodyWaterL', 'intracellularWaterL', 'extracellularWaterL', 'ecwRatio', 'proteinKg', 'mineralsKg', 'boneMineralContentKg', 'visceralFatAreaCm2', 'phaseAngleDeg', 'waistCircumferenceCm', 'heightCm', 'targetWeightKg', 'weightControlKg', 'fatControlKg', 'muscleControlKg'];
export const segments: Array<[string, string]> = [['Brazo derecho', 'rightArm'], ['Brazo izquierdo', 'leftArm'], ['Tronco', 'trunk'], ['Pierna derecha', 'rightLeg'], ['Pierna izquierda', 'leftLeg']];
export const rangeKeys = ['percentBodyFat', 'bmi', 'visceralFatLevel', 'waistHipRatio'];
// Hacia dónde mejora cada métrica; las que no están (peso, IMC) no se juzgan.
export const direction: Record<string, number> = { skeletalMuscleMassKg: 1, softLeanMassKg: 1, fatFreeMassKg: 1, inBodyScore: 1, percentBodyFat: -1, bodyFatMassKg: -1, visceralFatLevel: -1, waistHipRatio: -1, ecwRatio: -1 };

export const has = (values: Values, key: string) => values[key] !== null && values[key] !== undefined && values[key] !== '' && Number.isFinite(Number(values[key]));
export type WeightUnit = 'kg' | 'lb';
// Todo se guarda en kilogramos; la unidad sólo cambia lo que se escribe. Dibujar
// es síncrono, así que basta con fijarla mientras dura el dibujo.
let weightUnit: WeightUnit = 'kg';
export function inUnit<T>(unit: WeightUnit, draw: () => T): T {
  const before = weightUnit; weightUnit = unit;
  try { return draw(); } finally { weightUnit = before; }
}
const LB_PER_KG = 2.20462262;
export const weightText = (kg: number, digits: number) => `${(weightUnit === 'lb' ? kg * LB_PER_KG : kg).toFixed(digits)} ${weightUnit}`;
const withUnit = (key: string, value: number) => { const [, unit, digits] = metrics[key]; return unit === ' kg' ? weightText(value, digits) : `${value.toFixed(digits)}${unit}`; };
export const show = (values: Values, key: string) => (has(values, key) ? withUnit(key, Number(values[key])) : '-');

// El peso y el IMC dicen con qué estatura midió la balanza; si la leída del
// reporte difiere más de 1 cm (suele pasar con pies y pulgadas), se devuelve esa.
export function doubtfulHeight(values: Values): number | null {
  if (!['heightCm', 'weightKg', 'bmi'].every(key => has(values, key))) return null;
  const implied = Math.sqrt(Number(values.weightKg) / Number(values.bmi)) * 100;
  return Math.abs(implied - Number(values.heightCm)) > 1 ? implied : null;
}
export type Tone = 'good' | 'warn' | 'bad' | 'neutral' | null;
export type Zone = [number, boolean, Tone, string];
export type Scale = { desde: number; hasta: number; zonas: Zone[]; referencia: string };
// Cada zona es [límite, incluye el límite, color, texto]. Las fuentes de los
// rangos están en app.js, junto a la misma función.
export function scaleOf(key: string, sexo: Sex): Scale | null {
  if (key === 'bmi') return { desde: 15, hasta: 35, zonas: [[18.5, false, 'warn', 'Bajo peso'], [25, false, 'good', 'Normal'], [30, false, 'warn', 'Sobrepeso'], [Infinity, true, 'bad', 'Obesidad']], referencia: 'Normal: 18.5 a 24.9' };
  if (key === 'visceralFatLevel') return { desde: 0, hasta: 20, zonas: [[10, false, 'good', 'Normal'], [15, false, 'warn', 'Elevado'], [Infinity, true, 'bad', 'Alto']], referencia: 'Normal: 1 a 9 · Alto: 15 o más' };
  if (key === 'ecwRatio') return { desde: 0.34, hasta: 0.42, zonas: [[0.36, false, 'warn', 'Bajo'], [0.39, true, 'good', 'Normal'], [0.4, true, 'warn', 'Límite'], [Infinity, true, 'bad', 'Elevado']], referencia: 'Normal: 0.360 a 0.390' };
  if (!sexo) return null;
  const mujer = sexo === 'female'; const quien = mujer ? 'mujer' : 'hombre';
  const zonas = (min: number, max: number): Zone[] => [[min, false, 'warn', 'Bajo el rango'], [max, true, 'good', 'En rango'], [Infinity, true, 'warn', 'Sobre el rango']];
  if (key === 'percentBodyFat') return mujer ? { desde: 8, hasta: 43, zonas: zonas(18, 28), referencia: `Rango para ${quien}: 18 a 28%` } : { desde: 0, hasta: 35, zonas: zonas(10, 20), referencia: `Rango para ${quien}: 10 a 20%` };
  return mujer ? { desde: 0.65, hasta: 1, zonas: zonas(0.75, 0.85), referencia: `Rango para ${quien}: 0.75 a 0.85` } : { desde: 0.7, hasta: 1.05, zonas: zonas(0.8, 0.9), referencia: `Rango para ${quien}: 0.80 a 0.90` };
}
// Sin sexo o en menores de 18 no se clasifica: las escalas son de adulto.
export function classify(key: string, value: number, sex: Sex, age: number | null): { tone: Tone; text: string; scale: Scale | null } {
  if (age !== null && age < 18) return { tone: null, text: 'Sin rango: menor de edad', scale: null };
  const scale = scaleOf(key, sex);
  if (!scale) return { tone: null, text: 'Falta el sexo', scale: null };
  const [, , tone, text] = scale.zonas.find(([limit, inclusive]) => value < limit || (inclusive && value === limit))!;
  return { tone, text, scale };
}
export function changeOf(key: string, now: Values, before: Values | undefined): { value: number; tone: Tone; text: string } | null {
  if (!before || !has(now, key) || !has(before, key)) return null;
  const [, unit, digits] = metrics[key]; const value = Number((Number(now[key]) - Number(before[key])).toFixed(digits)); const way = direction[key] || 0;
  return { value, tone: !value || !way ? 'neutral' : (value > 0) === (way > 0) ? 'good' : 'bad', text: value ? `${value > 0 ? '+' : '-'}${unit === '%' ? `${Math.abs(value).toFixed(digits)} pp` : withUnit(key, Math.abs(value))}` : 'sin cambio' };
}
