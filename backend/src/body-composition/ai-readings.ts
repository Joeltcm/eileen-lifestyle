// Lecturas de reportes InBody con IA: unir las páginas de una misma medición y
// guardarlas para revisión sin pisar lo que ya está confirmado.
import type { TransactionSql } from 'postgres';
import type { ValidatedMeasurement } from '../inbody-analysis.js';

export type PageReading = { documentId: string; deviceModel: string | null; measurements: ValidatedMeasurement[] };
export type MergedReading = { documentId: string; deviceModel: string | null; testedAt: string; values: Record<string, number>; confidence: Record<string, number>; warnings: string[] };

// Panamá es UTC-5 todo el año. Las 12:00 en punto son el relleno de «el reporte no trae hora».
const panamaDay = (iso: string) => new Date(Date.parse(iso) - 5 * 3_600_000).toISOString().slice(0, 10);
export const withoutTime = (iso: string) => iso.slice(11, 19) === '17:00:00';

// Las páginas con hora van primero; una sin hora se une a la medición de ese día
// si hay una sola. Con dos en el mismo día queda aparte y la revisa Eileen.
export function mergeReadings(pages: PageReading[]) {
  const merged: MergedReading[] = [];
  const all = pages.flatMap(page => page.measurements.map(measurement => ({ page, measurement })));
  const ordered = [...all.filter(item => !withoutTime(item.measurement.testedAt)), ...all.filter(item => withoutTime(item.measurement.testedAt))];
  for (const { page, measurement } of ordered) {
    const sameDay = merged.filter(item => panamaDay(item.testedAt) === panamaDay(measurement.testedAt));
    const current = sameDay.find(item => item.testedAt === measurement.testedAt)
      || (withoutTime(measurement.testedAt) && sameDay.length === 1 ? sameDay[0] : undefined);
    if (!current) {
      merged.push({ documentId: page.documentId, deviceModel: page.deviceModel, testedAt: measurement.testedAt, values: { ...measurement.values } as Record<string, number>, confidence: { ...measurement.confidence }, warnings: [...measurement.warnings] });
      continue;
    }
    // Manda la hoja con más datos (la principal); la otra completa lo que falte.
    const richer = Object.keys(measurement.values).length > Object.keys(current.values).length;
    if (richer) current.documentId = page.documentId;
    current.deviceModel = (richer ? page.deviceModel || current.deviceModel : current.deviceModel || page.deviceModel);
    current.values = (richer ? { ...current.values, ...measurement.values } : { ...measurement.values, ...current.values }) as Record<string, number>;
    current.confidence = richer ? { ...current.confidence, ...measurement.confidence } : { ...measurement.confidence, ...current.confidence };
    current.warnings = [...new Set([...current.warnings, ...measurement.warnings])];
  }
  return merged.sort((a, b) => a.testedAt.localeCompare(b.testedAt));
}

// Una medición ya confirmada NO se sobrescribe: su fecha vuelve en `conflicts`.
// Las leídas antes de guardar la hora quedaron a las 12:00, así que el mismo
// reporte releído se reconoce por el día. El CSV trae su hora exacta: sólo choca
// si coincide completa.
export async function saveReadings(transaction: TransactionSql, clientId: string, readings: MergedReading[]) {
  const assessments = []; const conflicts: string[] = [];
  for (const reading of readings) {
    const { testedAt } = reading;
    const [existing] = await transaction`
      SELECT id, extraction_status, tested_at FROM inbody_assessments
      WHERE client_id = ${clientId} AND deleted_at IS NULL AND (
        tested_at = ${testedAt}
        OR (source <> 'csv' AND (tested_at AT TIME ZONE 'America/Panama')::date = ${panamaDay(testedAt)}::date
          AND (${withoutTime(testedAt)} OR (tested_at AT TIME ZONE 'America/Panama')::time = '12:00')))
      ORDER BY (tested_at = ${testedAt}) DESC, (extraction_status = 'ready') DESC LIMIT 1`;
    if (existing?.extraction_status === 'ready') { conflicts.push(testedAt); continue; }
    const [saved] = existing
      ? await transaction`
        UPDATE inbody_assessments SET document_id = ${reading.documentId}, device_model = COALESCE(${reading.deviceModel}, device_model),
          tested_at = ${withoutTime(testedAt) ? existing.tested_at : testedAt}, values = ${transaction.json(reading.values)}, confidence = ${transaction.json(reading.confidence)},
          extraction_status = 'review', review_notes = ${transaction.json(reading.warnings)}
        WHERE id = ${existing.id} RETURNING *`
      : await transaction`
        INSERT INTO inbody_assessments (client_id, document_id, device_model, tested_at, values, confidence, extraction_status, review_notes)
        VALUES (${clientId}, ${reading.documentId}, ${reading.deviceModel}, ${testedAt}, ${transaction.json(reading.values)}, ${transaction.json(reading.confidence)}, 'review', ${transaction.json(reading.warnings)})
        RETURNING *`;
    assessments.push(saved);
  }
  return { assessments, conflicts };
}
