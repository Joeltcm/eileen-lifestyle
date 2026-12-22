import { doubtfulHeight } from './body-composition/metrics.js';
import { z } from 'zod';
import sharp from 'sharp';
import { config } from './config.js';
import { deepseekChat, deepseekReady, jsonFromModel } from './deepseek.js';

const cloudflareReady = Boolean(config.CLOUDFLARE_ACCOUNT_ID && config.CLOUDFLARE_API_TOKEN);

export const inbodyAnalysisProvider = config.INBODY_ANALYSIS_PROVIDER;
export const inbodyAnalysisReady = inbodyAnalysisProvider === 'deepseek' ? deepseekReady : cloudflareReady;
export const inbodyAnalysisSetup = inbodyAnalysisProvider === 'deepseek'
  ? 'Agrega DEEPSEEK_API_KEY a Railway. El análisis visual usa DeepSeek Vision.'
  : 'Agrega a Railway un token de Cloudflare con permisos Workers AI Read y Edit.';

const metricKeys = [
  'heightCm', 'weightKg', 'softLeanMassKg', 'fatFreeMassKg', 'totalBodyWaterL', 'proteinKg', 'mineralsKg',
  'skeletalMuscleMassKg', 'bodyFatMassKg', 'percentBodyFat', 'bmi', 'inBodyScore', 'visceralFatAreaCm2',
  'visceralFatLevel', 'ecwRatio', 'phaseAngleDeg', 'intracellularWaterL', 'extracellularWaterL',
  'basalMetabolicRateKcal', 'waistHipRatio', 'waistCircumferenceCm', 'boneMineralContentKg',
  'recommendedCaloriesKcal', 'targetWeightKg', 'weightControlKg', 'fatControlKg', 'muscleControlKg',
  'rightArmLeanKg', 'rightArmLeanPercentIdeal', 'rightArmLeanPercentCurrent', 'leftArmLeanKg', 'leftArmLeanPercentIdeal', 'leftArmLeanPercentCurrent',
  'trunkLeanKg', 'trunkLeanPercentIdeal', 'trunkLeanPercentCurrent', 'rightLegLeanKg', 'rightLegLeanPercentIdeal', 'rightLegLeanPercentCurrent',
  'leftLegLeanKg', 'leftLegLeanPercentIdeal', 'leftLegLeanPercentCurrent', 'rightArmFatKg', 'rightArmFatPercent', 'leftArmFatKg', 'leftArmFatPercent',
  'trunkFatKg', 'trunkFatPercent', 'rightLegFatKg', 'rightLegFatPercent', 'leftLegFatKg', 'leftLegFatPercent',
  'rightArmEcwRatio', 'leftArmEcwRatio', 'trunkEcwRatio', 'rightLegEcwRatio', 'leftLegEcwRatio'
] as const;

export type InBodyMetricKey = typeof metricKeys[number];
export type InBodyValues = Partial<Record<InBodyMetricKey, number>>;

const measurementSchema = z.object({
  testedAt: z.string().min(8),
  values: z.record(z.string(), z.union([z.number(), z.string(), z.null()])).default({}),
  confidence: z.record(z.string(), z.coerce.number().min(0).max(1)).default({})
});

const extractionSchema = z.object({
  deviceModel: z.string().nullable().optional(),
  measurements: z.array(measurementSchema).default([]),
  warnings: z.array(z.string()).default([])
});

export type ValidatedMeasurement = {
  testedAt: string;
  values: InBodyValues;
  confidence: Record<string, number>;
  warnings: string[];
};

export function validateInBodyValues(values: InBodyValues, requireCore = true) {
  const warnings: string[] = [];
  if (requireCore) {
    if (!values.weightKg) warnings.push('No se encontró el peso');
    if (!values.skeletalMuscleMassKg) warnings.push('No se encontró la masa muscular esquelética');
    if (!values.percentBodyFat && !values.bodyFatMassKg) warnings.push('No se encontró la grasa corporal');
  }
  if (values.weightKg && values.bodyFatMassKg && values.percentBodyFat) {
    const calculated = values.bodyFatMassKg / values.weightKg * 100;
    if (Math.abs(calculated - values.percentBodyFat) > 1.5) warnings.push('El porcentaje de grasa no coincide con peso y masa grasa');
  }
  const implied = doubtfulHeight(values);
  if (implied) warnings.push(`La estatura leída (${values.heightCm} cm) no cuadra con el peso y el IMC, que corresponden a unos ${implied.toFixed(0)} cm`);
  return warnings;
}

export const ranges: Partial<Record<InBodyMetricKey, [number, number]>> = {
  heightCm: [100, 230], weightKg: [20, 400], softLeanMassKg: [5, 200], fatFreeMassKg: [5, 250], totalBodyWaterL: [5, 150],
  proteinKg: [1, 50], mineralsKg: [0.5, 20], skeletalMuscleMassKg: [5, 120], bodyFatMassKg: [0, 250], percentBodyFat: [1, 75],
  bmi: [10, 80], inBodyScore: [0, 120], visceralFatAreaCm2: [0, 500], visceralFatLevel: [1, 30], ecwRatio: [0.3, 0.5], phaseAngleDeg: [0, 20],
  intracellularWaterL: [1, 120], extracellularWaterL: [1, 80], basalMetabolicRateKcal: [500, 5000], waistHipRatio: [0.3, 2], waistCircumferenceCm: [30, 250],
  boneMineralContentKg: [0.5, 15], recommendedCaloriesKcal: [500, 6000], targetWeightKg: [20, 400], weightControlKg: [-100, 100], fatControlKg: [-100, 100], muscleControlKg: [-100, 100],
  rightArmLeanKg: [0, 50], leftArmLeanKg: [0, 50], trunkLeanKg: [0, 100], rightLegLeanKg: [0, 80], leftLegLeanKg: [0, 80],
  rightArmLeanPercentIdeal: [0, 500], rightArmLeanPercentCurrent: [0, 500], leftArmLeanPercentIdeal: [0, 500], leftArmLeanPercentCurrent: [0, 500], trunkLeanPercentIdeal: [0, 500], trunkLeanPercentCurrent: [0, 500], rightLegLeanPercentIdeal: [0, 500], rightLegLeanPercentCurrent: [0, 500], leftLegLeanPercentIdeal: [0, 500], leftLegLeanPercentCurrent: [0, 500],
  rightArmFatKg: [0, 100], leftArmFatKg: [0, 100], trunkFatKg: [0, 150], rightLegFatKg: [0, 100], leftLegFatKg: [0, 100], rightArmFatPercent: [0, 1000], leftArmFatPercent: [0, 1000], trunkFatPercent: [0, 1000], rightLegFatPercent: [0, 1000], leftLegFatPercent: [0, 1000],
  rightArmEcwRatio: [0.25, 0.6], leftArmEcwRatio: [0.25, 0.6], trunkEcwRatio: [0.25, 0.6], rightLegEcwRatio: [0.25, 0.6], leftLegEcwRatio: [0.25, 0.6]
};

const canonicalKeys = metricKeys.join(', ');
const prompt = `Read this InBody body-composition report and return ONLY valid JSON with these top-level keys:
- deviceModel: the machine model as a string, or null.
- measurements: an array of objects. Each object must contain testedAt, values, and confidence.
- warnings: an array of short data-quality messages.

The values object may only use these canonical keys: ${canonicalKeys}.

Report-type rules:
- MAIN RESULT SHEET: return exactly ONE measurement. Read testedAt only from the top header labeled "Test Date / Time". Ignore the miniature "Body Composition History" graph at the bottom because separate history pages are processed independently.
- BODY COMPOSITION HISTORY PAGE: return one measurement for every dated column in the charts. Combine all metric rows that share a date. Do not interpret a header date range as a measurement.

General rules:
- Dates are printed as DD.MM.YY or DD.MM.YYYY. Return testedAt as YYYY-MM-DDTHH:mm with the exact time printed next to the date, without converting it and without any time zone. If no time is printed, return only YYYY-MM-DD.
- Omit any metric that is not clearly visible. Never infer or guess a number.
- Use decimal points and preserve negative signs.
- heightCm: if the height is printed in feet and inches, convert it as (feet * 12 + inches) * 2.54, keeping the decimals of the inches (5ft. 04.6in. is 164.1).
- confidence is an object of 0-to-1 scores by metric; use an empty object when uncertain.
- Distinguish visceralFatAreaCm2 (Visceral Fat Area/VFA in cm², often a decimal such as 93.8) from visceralFatLevel (Visceral Fat Level, typically an integer 1-30). Never put an area value in the level field.
- For segmental lean analysis, use the matching segment LeanKg plus PercentIdeal and PercentCurrent when both bars are visible. For segmental fat use FatKg and FatPercent. For segmental ECW use the ratio fields.
- Never return patient name, ID, birth date, diagnosis, recommendations, or medical interpretation.`;

// Errores de Cloudflare Workers AI (los de DeepSeek los traduce deepseek.ts).
function apiError(payload: unknown, status: number) {
  const body = payload as { errors?: Array<{ message?: string }>; error?: string | { message?: string } };
  const errorMessage = typeof body?.error === 'string' ? body.error : body?.error?.message;
  const detail = body?.errors?.map(error => error.message).filter(Boolean).join('; ') || errorMessage;
  if (status === 401 || status === 403) return new Error('El token de Cloudflare no tiene permiso para Workers AI');
  return new Error(detail || `Cloudflare respondió con estado ${status}`);
}


async function cloudflareRequest(path: string, init: RequestInit) {
  if (!cloudflareReady) throw new Error('El análisis de documentos PDF requiere configurar Cloudflare como proveedor alternativo');
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${config.CLOUDFLARE_ACCOUNT_ID}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${config.CLOUDFLARE_API_TOKEN}`, ...(init.headers || {}) },
    signal: AbortSignal.timeout(90000)
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !(payload as { success?: boolean }).success) throw apiError(payload, response.status);
  return payload as { result?: unknown };
}

async function extractWithCloudflare(imageUrl: string, fileName = '') {
  const model = config.CLOUDFLARE_VISION_MODEL.split('/').map(encodeURIComponent).join('/');
  const payload = await cloudflareRequest(`/ai/run/${model}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messages: [
        { role: 'system', content: 'You extract body-composition report data. Return only valid JSON and never include patient identity.' },
        { role: 'user', content: [{ type: 'text', text: `${prompt}\nSource filename: ${fileName || 'not provided'}.` }, { type: 'image_url', image_url: { url: imageUrl, detail: 'high' } }] }
      ],
      response_format: { type: 'json_object' }, temperature: 0, max_completion_tokens: 1500,
      chat_template_kwargs: { enable_thinking: false }, stream: false
    })
  });
  const outer = payload.result as { result?: unknown } | undefined;
  const result = (outer?.result ?? outer) as { answer?: unknown; response?: unknown; choices?: Array<{ message?: { content?: unknown } }> } | undefined;
  return extractionSchema.parse(jsonFromModel(result?.choices?.[0]?.message?.content ?? result?.answer ?? result?.response ?? result, 'El lector no devolvió resultados estructurados'));
}


async function extractWithDeepSeek(imageUrl: string, fileName = '') {
  const contenido = await deepseekChat({
    model: config.DEEPSEEK_VISION_MODEL,
    temperature: 0,
    response_format: { type: 'json_object' },
    // Leer cifras de un reporte es transcripción, no razonamiento. Con el modo
    // de pensamiento activo (el de fábrica) el modelo gastaba el presupuesto
    // completo razonando y devolvía el contenido vacío.
    thinking: { type: 'disabled' },
    max_tokens: 4000,
    messages: [
      { role: 'system', content: 'You extract body-composition report data. Return only valid JSON and never include patient identity.' },
      {
        role: 'user',
        content: [
          { type: 'text', text: `${prompt}\nSource filename: ${fileName || 'not provided'}.` },
          { type: 'image_url', image_url: { url: imageUrl } }
        ]
      }
    ]
  });
  return extractionSchema.parse(jsonFromModel(contenido, 'El lector no devolvió resultados estructurados'));
}

export async function extractInBodyImage(imageUrl: string, fileName = '') {
  return inbodyAnalysisProvider === 'deepseek'
    ? extractWithDeepSeek(imageUrl, fileName)
    : extractWithCloudflare(imageUrl, fileName);
}

export function isInBodyHistoryImage(fileName: string) {
  return /body[\s_-]*history/i.test(fileName);
}

export async function prepareInBodyImage(body: Buffer, fileName: string) {
  const metadata = await sharp(body).metadata();
  const source = sharp(body);
  const oriented = isInBodyHistoryImage(fileName) && metadata.width && metadata.height && metadata.height > metadata.width
    ? source.rotate(270)
    : source.rotate();
  const rotated = await oriented
    .resize({ width: 1800, withoutEnlargement: true })
    .jpeg({ quality: 92 })
    .toBuffer();
  return `data:image/jpeg;base64,${rotated.toString('base64')}`;
}

export async function extractInBodyDocument(body: Buffer, fileName: string, contentType: string) {
  if (inbodyAnalysisProvider === 'deepseek') {
    throw new Error('DeepSeek Vision procesa páginas de InBody en JPG, PNG o WebP. Exporta el PDF en imágenes para analizarlo.');
  }
  const form = new FormData();
  form.append('files', new Blob([Uint8Array.from(body)], { type: contentType }), fileName);
  form.append('conversionOptions', JSON.stringify({ output: { format: 'text' }, pdf: { metadata: false } }));
  const converted = await cloudflareRequest('/ai/tomarkdown', { method: 'POST', body: form });
  const pages = converted.result as Array<{ data?: string; error?: string }>;
  const text = pages?.map(page => page.data || '').join('\n').trim();
  if (!text) throw new Error(pages?.[0]?.error || 'No fue posible leer el contenido del PDF');
  const model = config.CLOUDFLARE_TEXT_MODEL.split('/').map(encodeURIComponent).join('/');
  const payload = await cloudflareRequest(`/ai/run/${model}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages: [{ role: 'system', content: prompt }, { role: 'user', content: `Texto extraído del reporte:\n${text.slice(0, 30000)}` }], response_format: { type: 'json_object' }, temperature: 0, max_completion_tokens: 1500, chat_template_kwargs: { enable_thinking: false }, stream: false })
  });
  const outer = payload.result as { result?: unknown } | undefined;
  const result = (outer?.result ?? outer) as { response?: unknown; answer?: unknown; choices?: Array<{ message?: { content?: unknown } }> } | undefined;
  return extractionSchema.parse(jsonFromModel(result?.choices?.[0]?.message?.content ?? result?.response ?? result?.answer ?? result, 'El lector no devolvió resultados estructurados'));
}

function numberValue(value: unknown) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const normalized = value.trim().replace(/\s/g, '').replace(',', '.').replace(/[^0-9.+-]/g, '');
  const parsed = Number(normalized); return Number.isFinite(parsed) ? parsed : null;
}

// Lee la fecha y la hora tal como las imprime el reporte (hora de Panamá). La
// zona que agregue el modelo se ignora: el reporte no trae ninguna. Sin hora,
// quedan las 12:00.
export function reportDate(value: string) {
  const iso = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})(.*)$/);
  const local = iso ? null : value.trim().match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})(\D.*)?$/);
  if (!iso && !local) return null;
  const [year, month, day, rest] = iso ? iso.slice(1) : [local![3].length === 2 ? `20${local![3]}` : local![3], local![2].padStart(2, '0'), local![1].padStart(2, '0'), local![4] || ''];
  const time = rest.match(/^[\s.,T]*(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?\s*([ap])?/i);
  let hour = time ? Number(time[1]) : 12; const minute = time ? Number(time[2]) : 0;
  if (time?.[3]) hour = (hour % 12) + (time[3].toLowerCase() === 'p' ? 12 : 0);
  // 00:00 es lo que pone el modelo cuando no ve la hora.
  if (hour > 23 || minute > 59 || (hour === 0 && minute === 0)) return reportDate(`${year}-${month}-${day}`);
  const midnight = new Date(`${year}-${month}-${day}T00:00:00Z`);
  if (Number.isNaN(midnight.getTime()) || midnight.toISOString().slice(0, 10) !== `${year}-${month}-${day}`) return null;
  return new Date(midnight.getTime() + ((hour + 5) * 60 + minute) * 60_000).toISOString();
}

function allowedMetricsForFile(fileName: string) {
  const historyPage = fileName.match(/body[\s_-]*history[\s_-]*(\d+)/i);
  if (!historyPage) return new Set<InBodyMetricKey>(metricKeys);
  if (historyPage[1] === '0') return new Set<InBodyMetricKey>(['weightKg', 'skeletalMuscleMassKg', 'bodyFatMassKg', 'percentBodyFat', 'ecwRatio']);
  if (historyPage[1] === '1') return new Set<InBodyMetricKey>(['bmi', 'visceralFatLevel', 'visceralFatAreaCm2']);
  if (historyPage[1] === '2' || historyPage[1] === '3') return new Set<InBodyMetricKey>(metricKeys.filter(key => /(?:Arm|Leg|trunk)(?:Lean|Fat|Ecw)/.test(key)));
  return new Set<InBodyMetricKey>();
}

export function validateExtraction(raw: z.infer<typeof extractionSchema>, fileName = '') {
  const validated: ValidatedMeasurement[] = [];
  const allowedMetrics = allowedMetricsForFile(fileName);
  for (const measurement of raw.measurements) {
    const warnings = [...raw.warnings]; const testedAt = reportDate(measurement.testedAt);
    if (!testedAt) { warnings.push(`Fecha no reconocida: ${measurement.testedAt}`); continue; }
    const values: InBodyValues = {}; const confidence: Record<string, number> = {};
    for (const key of metricKeys) {
      if (!allowedMetrics.has(key)) continue;
      const value = numberValue(measurement.values[key]); if (value === null) continue;
      const range = ranges[key];
      if (range && (value < range[0] || value > range[1])) { warnings.push(`${key} fuera de rango plausible (${value})`); continue; }
      values[key] = value; confidence[key] = Math.min(measurement.confidence[key] ?? 0.7, 0.95);
    }
    warnings.push(...validateInBodyValues(values, false));
    if (Object.keys(values).length) validated.push({ testedAt, values, confidence, warnings: [...new Set(warnings)] });
  }
  // En una página de historial el puntaje impreso es el de la última medición:
  // no se reparte a las demás columnas.
  const latest = validated.reduce((last, item) => item.testedAt > last ? item.testedAt : last, '');
  for (const item of validated) if (item.testedAt !== latest) { delete item.values.inBodyScore; delete item.confidence.inBodyScore; }
  return { deviceModel: raw.deviceModel || null, measurements: validated };
}
