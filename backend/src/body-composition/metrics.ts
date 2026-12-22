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
export const rangeKeys = ['bmi', 'visceralFatLevel', 'percentBodyFat', 'waistHipRatio'];

export const has = (values: Values, key: string) => values[key] !== null && values[key] !== undefined && values[key] !== '' && Number.isFinite(Number(values[key]));
export const show = (values: Values, key: string) => (has(values, key) ? `${Number(values[key]).toFixed(metrics[key][2])}${metrics[key][1]}` : '-');

export function rangeOf(key: string, sex: Sex): [number, number] | null {
  if (key === 'bmi') return [18.5, 25];
  if (key === 'visceralFatLevel') return [0, 10];
  if (!sex) return null;
  if (key === 'percentBodyFat') return sex === 'female' ? [18, 28] : [10, 20];
  return sex === 'female' ? [0.75, 0.85] : [0.8, 0.9];
}
// Sin sexo o en menores de 18 no se clasifica: los rangos son de adulto.
export function classify(key: string, value: number, sex: Sex, age: number | null): { text: string; range: [number, number] | null } {
  if (age !== null && age < 18) return { text: 'Sin rango: menor de edad', range: null };
  const range = rangeOf(key, sex);
  if (!range) return { text: 'Falta el sexo', range: null };
  // IMC y grasa visceral: el límite superior ya queda fuera.
  const over = key === 'bmi' || key === 'visceralFatLevel' ? value >= range[1] : value > range[1];
  return { text: over ? 'Sobre el rango' : value < range[0] ? 'Bajo el rango' : 'En rango', range };
}
