// Informe de composición corporal en PDF. Sólo dibuja la instantánea guardada:
// no consulta ni recalcula mediciones.
import { brandHeader, colors, ensureSpace, infoPair, pdfBuffer, summaryBoxes, table } from '../billing-reports.js';
import { fechaDmy } from '../panama-date.js';
import { withoutTime } from './ai-readings.js';
import { classify, extraKeys, has, metrics, rangeKeys, segments, show, type Sex, type Values } from './metrics.js';

export type ReportReading = { testedAt: string; device: string; values: Values };
export type ReportSnapshot = { client: string; trainer: string; sex: Sex; heightCm: number | null; birthDate: string | null; readings: ReportReading[] };
export type ReportNotes = { observations: string; goals: string; nextEvaluation: string | null };

const TITLE = 'Composición corporal';
const LEFT = 42; const WIDTH = 528;
const device = (name: string) => `InBody ${name.replace(/^InBody\s*/i, '')}`.trim();
// Las fuentes del PDF sólo tienen letras latinas: un emoji saldría como basura.
const printable = (text: string) => text.replace(/[^\n\x20-\x7e\u00a0-\u00ff–—‘’“”•…€]/g, '').replace(/ +([.,;:])/g, '$1').trim();
const hour = (iso: string) => new Intl.DateTimeFormat('en-US', { timeZone: 'America/Panama', hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(iso)).replace(/\s*AM/, ' a. m.').replace(/\s*PM/, ' p. m.');
const when = (iso: string) => `${fechaDmy(new Date(iso))}${withoutTime(new Date(iso).toISOString()) ? '' : ` ${hour(iso)}`}`;

function ageOn(birthDate: string | null, iso: string) {
  if (!birthDate) return null;
  const [y, m, d] = birthDate.split('-').map(Number); const [day, month, year] = fechaDmy(new Date(iso)).split('-').map(Number);
  const age = year - y - (month < m || (month === m && day < d) ? 1 : 0);
  return age >= 0 && age < 130 ? age : null;
}
function heading(document: PDFKit.PDFDocument, text: string, needed: number, note = '') {
  ensureSpace(document, needed + 28, TITLE);
  const y = document.y + 8;
  document.font('Helvetica-Bold').fontSize(11).fillColor(colors.ink).text(text, LEFT, y, { lineBreak: false });
  if (note) { const x = LEFT + document.widthOfString(text) + 10; document.font('Helvetica').fontSize(8).fillColor(colors.muted).text(note, x, y + 2.5, { lineBreak: false }); }
  document.y = y + 20;
}

// Barra con la zona de referencia. El estado va escrito: se entiende en blanco y negro.
function rangeRow(document: PDFKit.PDFDocument, key: string, values: Values, sex: Sex, age: number | null) {
  const value = Number(values[key]); const { text, range } = classify(key, value, sex, age); const y = document.y;
  document.font('Helvetica').fontSize(9).fillColor(colors.ink).text(metrics[key][0], LEFT, y, { width: 125, lineBreak: false });
  document.font('Helvetica-Bold').text(show(values, key), LEFT + 125, y, { width: 50, align: 'right', lineBreak: false });
  if (range) {
    const x = LEFT + 190; const w = 170; const from = key === 'visceralFatLevel' ? 0 : 0.25; const span = key === 'visceralFatLevel' ? 0.5 : 0.25;
    const mark = Math.min(0.98, Math.max(0.02, from + ((value - range[0]) / (range[1] - range[0])) * span));
    document.rect(x, y + 1, w, 7).fill(colors.line); document.rect(x + w * from, y + 1, w * span, 7).fill('#a9cbb8'); document.rect(x + w * mark - 1.5, y - 2, 3, 13).fill(colors.ink);
    const digits = key === 'waistHipRatio' ? 2 : 0;
    const reference = key === 'visceralFatLevel' ? 'menos de 10' : key === 'bmi' ? '18.5 a 24.9' : `${range[0].toFixed(digits)} a ${range[1].toFixed(digits)}${metrics[key][1]}`;
    document.font('Helvetica').fontSize(8).fillColor(colors.muted).text(`Ref. ${reference}`, x + w + 10, y, { width: 78, lineBreak: false });
  }
  document.font('Helvetica-Bold').fontSize(8).fillColor(colors.ink).text(text, LEFT + WIDTH - 100, y, { width: 100, align: 'right', lineBreak: false });
  document.y = y + 19;
}
function extraGrid(document: PDFKit.PDFDocument, values: Values, keys: string[]) {
  const columns = 3; const width = (WIDTH - 24) / columns; const rows = Math.ceil(keys.length / columns); const top = document.y;
  keys.forEach((key, index) => {
    const x = LEFT + (index % columns) * (width + 12); const y = top + Math.floor(index / columns) * 15;
    document.font('Helvetica').fontSize(8).fillColor(colors.muted).text(metrics[key][0], x, y, { width: width - 55, lineBreak: false });
    document.font('Helvetica-Bold').fillColor(colors.ink).text(show(values, key), x + width - 60, y, { width: 60, align: 'right', lineBreak: false });
  });
  document.y = top + rows * 15 + 3;
}
const segmentsIn = (values: Values) => segments.filter(([, key]) => has(values, `${key}LeanKg`) || has(values, `${key}FatKg`));
function segmentGrid(document: PDFKit.PDFDocument, values: Values) {
  const cell = (key: string, digits: number, unit: string) => (has(values, key) ? `${Number(values[key]).toFixed(digits)}${unit}` : '-');
  const columns: Array<[string, number, (key: string) => string]> = [
    ['Segmento', 128, () => ''], ['Magra', 80, key => cell(`${key}LeanKg`, 2, ' kg')], ['% del ideal', 80, key => cell(`${key}LeanPercentIdeal`, 0, '%')],
    ['Grasa', 80, key => cell(`${key}FatKg`, 2, ' kg')], ['% del estándar', 80, key => cell(`${key}FatPercent`, 0, '%')], ['ECW', 80, key => cell(`${key}EcwRatio`, 3, '')]
  ];
  const line = (texts: string[], bold: boolean) => {
    const y = document.y; let x = LEFT;
    texts.forEach((text, index) => { document.font(bold || index === 0 ? 'Helvetica-Bold' : 'Helvetica').fontSize(8).fillColor(bold ? colors.muted : colors.ink).text(text, x, y, { width: columns[index][1], align: index ? 'right' : 'left', lineBreak: false }); x += columns[index][1]; });
    document.moveTo(LEFT, y + 12).lineTo(LEFT + WIDTH, y + 12).lineWidth(0.5).stroke(colors.line); document.y = y + 16;
  };
  line(columns.map(([label]) => label), true);
  for (const [label, key] of segmentsIn(values)) line(columns.map(([, , read], index) => (index ? read(key) : label)), false);
  document.y += 2;
}
// Lo que la última medición no trae, de la anterior más reciente que sí lo tenga.
export function olderData(readings: ReportReading[]) {
  const latest = readings[readings.length - 1]; const previous = readings.slice(0, -1).reverse();
  const blocks = previous.map(reading => ({ reading, keys: [] as string[], segments: false }));
  for (const key of extraKeys) if (!has(latest.values, key)) blocks.find(block => has(block.reading.values, key))?.keys.push(key);
  if (!segmentsIn(latest.values).length) { const block = blocks.find(item => segmentsIn(item.reading.values).length); if (block) block.segments = true; }
  return blocks.filter(block => block.keys.length || block.segments);
}

function sparklines(document: PDFKit.PDFDocument, readings: ReportReading[], keys: string[]) {
  const gap = 10; const width = (WIDTH - gap * (keys.length - 1)) / keys.length; const top = document.y;
  keys.forEach((key, index) => {
    const x = LEFT + index * (width + gap); const points = readings.filter(reading => has(reading.values, key)).map(reading => ({ t: new Date(reading.testedAt).getTime(), v: Number(reading.values[key]) }));
    const [min, max] = [Math.min(...points.map(p => p.v)), Math.max(...points.map(p => p.v))]; const [start, end] = [points[0].t, points[points.length - 1].t];
    const at = (p: { t: number; v: number }) => [x + 12 + ((p.t - start) / ((end - start) || 1)) * (width - 24), top + (max === min ? 43 : 58 - ((p.v - min) / (max - min)) * 30)] as const;
    document.roundedRect(x, top, width, 84, 6).fill(colors.pale);
    document.font('Helvetica-Bold').fontSize(8).fillColor(colors.ink).text(metrics[key][0], x + 8, top + 8, { width: width - 16, lineBreak: false });
    points.forEach((p, i) => { const [px, py] = at(p); if (i) document.lineTo(px, py); else document.moveTo(px, py); });
    document.lineWidth(1.5).stroke(colors.rose); points.forEach(p => { const [px, py] = at(p); document.circle(px, py, 2.2).fill(colors.rose); });
    const text = (value: number) => show({ [key]: value }, key);
    document.font('Helvetica').fontSize(7.5).fillColor(colors.ink).text(text(points[0].v), x + 8, top + 69, { width: width - 16, lineBreak: false });
    document.font('Helvetica-Bold').text(text(points[points.length - 1].v), x + 8, top + 69, { width: width - 16, align: 'right', lineBreak: false });
  });
  document.y = top + 94;
}
function change(key: string, now: Values, before: Values) {
  if (!has(now, key) || !has(before, key)) return '-';
  const [, unit, digits] = metrics[key]; const text = (Number(now[key]) - Number(before[key])).toFixed(digits);
  return Number(text) === 0 ? 'Sin cambio' : `${Number(text) > 0 ? '+' : ''}${text}${unit === '%' ? ' pp' : unit}`;
}

export function bodyCompositionPdf(snapshot: ReportSnapshot, notes: ReportNotes, issuedAt: Date) {
  const { readings, sex } = snapshot; const current = readings[readings.length - 1]; const { values } = current; const age = ageOn(snapshot.birthDate, current.testedAt);
  // La del expediente; si falta, la última que haya leído un InBody.
  const height = snapshot.heightCm ?? readings.slice().reverse().find(reading => has(reading.values, 'heightCm'))?.values.heightCm;
  return pdfBuffer(document => {
    brandHeader(document, TITLE, `Medición del ${when(current.testedAt)} · ${device(current.device)}`);
    const person = [sex ? (sex === 'female' ? 'Mujer' : 'Hombre') : '', age === null ? '' : `${age} ${age === 1 ? 'año' : 'años'}`, height ? `${Number(height)} cm` : ''].filter(Boolean).join(' · ');
    const top = document.y;
    infoPair(document, 'Cliente', printable(snapshot.client), LEFT, top, 190); infoPair(document, 'Datos', person, 240, top, 150); infoPair(document, 'Entrenadora', printable(snapshot.trainer), 400, top, 170);
    document.y = top + 38;
    summaryBoxes(document, ['inBodyScore', 'weightKg', 'skeletalMuscleMassKg', 'percentBodyFat', 'bodyFatMassKg'].filter(key => has(values, key)).map(key => ({ label: key === 'skeletalMuscleMassKg' ? 'Músculo' : metrics[key][0], value: show(values, key) })));

    const ranged = rangeKeys.filter(key => has(values, key));
    if (ranged.length) { heading(document, 'Dónde está cada valor', ranged.length * 19); ranged.forEach(key => rangeRow(document, key, values, sex, age)); }
    const balance = [['upperBalanceCode', 'Superior'], ['lowerBalanceCode', 'Inferior'], ['upperLowerBalanceCode', 'Superior-inferior']].filter(([key]) => has(values, key)).map(([key, label]) => `${label}: ${Number(values[key]) === 0 ? 'equilibrado' : `código ${Number(values[key])}`}`);
    if (has(values, 'legMuscleLevel')) balance.push(`Músculo de piernas: nivel ${show(values, 'legMuscleLevel')}`);
    if (balance.length) { heading(document, 'Equilibrio y piernas', 16); document.font('Helvetica').fontSize(9).fillColor(colors.ink).text(balance.join('   ·   '), LEFT, document.y, { width: WIDTH }); document.y += 2; }
    const extra = extraKeys.filter(key => has(values, key));
    if (extra.length) { heading(document, 'Más datos', Math.ceil(extra.length / 3) * 15); extraGrid(document, values, extra); }
    if (segmentsIn(values).length) { heading(document, 'Por segmento', 100); segmentGrid(document, values); }
    for (const block of olderData(readings)) {
      heading(document, `${device(block.reading.device)} · ${fechaDmy(new Date(block.reading.testedAt))}`, Math.ceil(block.keys.length / 3) * 15 + (block.segments ? 100 : 0), 'Datos que la medición más reciente no trae.');
      if (block.keys.length) extraGrid(document, block.reading.values, block.keys);
      if (block.segments) segmentGrid(document, block.reading.values);
    }

    const compared = ['weightKg', 'skeletalMuscleMassKg', 'percentBodyFat', 'bodyFatMassKg', 'inBodyScore', 'bmi', 'visceralFatLevel', 'waistHipRatio'].filter(key => has(values, key));
    if (readings.length > 1) {
      const first = readings[0]; const previous = readings[readings.length - 2]; const three = readings.length > 2;
      const drawn = ['weightKg', 'skeletalMuscleMassKg', 'percentBodyFat', 'visceralFatLevel'].filter(key => readings.filter(reading => has(reading.values, key)).length > 1);
      heading(document, 'Evolución', 24 + compared.length * 29 + (drawn.length ? 100 : 0));
      const column = (label: string, reading: ReportReading, key: string) => ({ label: `${label} ${fechaDmy(new Date(reading.testedAt))}`, key, width: 100, align: 'right' as const });
      table(document, [
        { label: 'Medida', key: 'label', width: three ? 108 : 148 }, column('Inicial', first, 'first'), ...(three ? [column('Anterior', previous, 'previous')] : []), column('Actual', current, 'current'),
        ...(three ? [{ label: 'Cambio', key: 'recent', width: 60, align: 'right' as const }] : []), { label: three ? 'Total' : 'Cambio', key: 'total', width: 60, align: 'right' as const }
      ], compared.map(key => ({ label: metrics[key][0], first: show(first.values, key), previous: show(previous.values, key), current: show(values, key), recent: change(key, values, previous.values), total: change(key, values, first.values) })), TITLE);
      document.y += 10;
      if (drawn.length) sparklines(document, readings, drawn);
      const devices = [...new Set(readings.map(reading => device(reading.device)))];
      if (devices.length > 1) document.font('Helvetica').fontSize(8).fillColor(colors.muted).text(`Medido con equipos distintos (${devices.join(', ')}): una parte del cambio puede deberse al equipo.`, LEFT, document.y, { width: WIDTH });
    } else { ensureSpace(document, 24, TITLE); document.font('Helvetica').fontSize(9).fillColor(colors.muted).text('Medición inicial: la evolución aparece a partir de la segunda.', LEFT, document.y + 6, { width: WIDTH }); }
    document.y += 6;

    for (const [title, body] of [['Observaciones', printable(notes.observations)], ['Objetivos', printable(notes.goals)], ['Próxima evaluación', notes.nextEvaluation ? fechaDmy(notes.nextEvaluation) : '']]) {
      if (!body) continue;
      heading(document, title, 26);
      for (const paragraph of body.split('\n')) {
        document.font('Helvetica').fontSize(9.5);
        ensureSpace(document, document.heightOfString(paragraph || ' ', { width: WIDTH, lineGap: 2 }), TITLE);
        document.font('Helvetica').fontSize(9.5).fillColor(colors.ink).text(paragraph || ' ', LEFT, document.y, { width: WIDTH, lineGap: 2 });
      }
      document.y += 6;
    }
    ensureSpace(document, 24, TITLE);
    document.font('Helvetica').fontSize(7.5).fillColor(colors.muted).text(`Mediciones: ${device(current.device)}. Emitido el ${fechaDmy(issuedAt)}. Referencias generales para adultos; este informe no es un diagnóstico médico.`, LEFT, document.y + 6, { width: WIDTH });
  }, issuedAt);
}
