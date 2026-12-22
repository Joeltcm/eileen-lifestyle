// Informe de composición corporal en PDF. Sólo dibuja la instantánea guardada:
// no consulta ni recalcula mediciones.
import { brandHeader, colors, ensureSpace, pdfBuffer } from '../billing-reports.js';
import { fechaDmy } from '../panama-date.js';
import { withoutTime } from './ai-readings.js';
import { changeOf, classify, doubtfulHeight, extraKeys, has, inUnit, metrics, rangeKeys, segments, show, weightText, type Sex, type Tone, type Values, type WeightUnit } from './metrics.js';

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

// Los mismos colores que la pantalla. El estado va siempre escrito: el informe
// también se entiende impreso en blanco y negro.
const tones = {
  good: { fill: '#f0fdfa', line: '#99f6e4', text: '#0f766e', zone: '#5eead4' }, warn: { fill: '#fffbeb', line: '#fde68a', text: '#92400e', zone: '#fcd34d' },
  bad: { fill: '#fff1f2', line: '#fecdd3', text: '#be123c', zone: '#fb7185' }, neutral: { fill: '#f7f4f6', line: '#ece5e7', text: '#6d6067', zone: '#d8ced3' }
};
const toneOf = (tone: Tone) => tones[tone ?? 'neutral'];
const MUSCLE = '#a78bfa'; const FAT = '#fbbf24';
const GAP = 8;
type Reader = { sex: Sex; age: number | null };

// Reparte tarjetas en columnas; cada fila se mueve entera si no cabe.
function cards(document: PDFKit.PDFDocument, keys: string[], columns: number, height: number, draw: (key: string, x: number, y: number, width: number) => void) {
  const width = (WIDTH - GAP * (columns - 1)) / columns;
  for (let start = 0; start < keys.length; start += columns) {
    ensureSpace(document, height, TITLE); const y = document.y;
    keys.slice(start, start + columns).forEach((key, index) => draw(key, LEFT + index * (width + GAP), y, width));
    document.y = y + height + GAP;
  }
}
// El triángulo se dibuja: las fuentes del PDF no lo traen.
function changeText(document: PDFKit.PDFDocument, change: ReturnType<typeof changeOf>, right: number, y: number, size = 8) {
  if (!change) return;
  const { text } = toneOf(change.tone); document.font('Helvetica-Bold').fontSize(size); const width = document.widthOfString(change.text); const x = right - width;
  document.fillColor(text).text(change.text, x, y, { lineBreak: false });
  if (change.value > 0) document.polygon([x - 8, y + 6], [x - 3, y + 6], [x - 5.5, y + 1]).fill(text); else if (change.value < 0) document.polygon([x - 8, y + 1], [x - 3, y + 1], [x - 5.5, y + 6]).fill(text);
}
function valueCard(document: PDFKit.PDFDocument, key: string, values: Values, before: Values | undefined, x: number, y: number, width: number) {
  document.roundedRect(x, y, width, 42, 7).fill(tones.neutral.fill);
  document.font('Helvetica').fontSize(8).fillColor(colors.muted).text(metrics[key][0], x + 10, y + 8, { lineBreak: false });
  document.font('Helvetica-Bold').fontSize(14).fillColor(colors.ink).text(show(values, key), x + 10, y + 21, { lineBreak: false });
  changeText(document, changeOf(key, values, before), x + width - 10, y + 25);
}
function indicator(document: PDFKit.PDFDocument, key: string, values: Values, before: Values | undefined, { sex, age }: Reader, x: number, y: number, width: number) {
  const value = Number(values[key]); const { tone, text, scale } = classify(key, value, sex, age); const color = toneOf(tone);
  document.roundedRect(x, y, width, 72, 7).lineWidth(0.8).fillAndStroke(color.fill, color.line);
  document.font('Helvetica-Bold').fontSize(8.5).fillColor(color.text).text(metrics[key][0], x + 10, y + 8, { lineBreak: false });
  document.fontSize(15).text(show(values, key), x + 10, y + 20, { lineBreak: false });
  document.fontSize(8); const pill = document.widthOfString(text) + 14;
  document.roundedRect(x + width - 10 - pill, y + 6, pill, 14, 7).fillAndStroke('#ffffff', color.text); document.fillColor(color.text).text(text, x + width - 3 - pill, y + 9.5, { lineBreak: false });
  changeText(document, changeOf(key, values, before), x + width - 10, y + 25);
  if (!scale) return;
  const left = x + 10; const full = width - 20; const at = (n: number) => left + Math.min(1, Math.max(0, (n - scale.desde) / (scale.hasta - scale.desde))) * full; const top = y + 39;
  document.save(); document.roundedRect(left, top, full, 7, 3.5).clip(); let from = left;
  for (const [limit, , zone] of scale.zonas) { const to = at(limit); document.rect(from, top, to - from, 7).fill(toneOf(zone).zone); from = to; }
  document.restore();
  const mark = Math.min(left + full - 2, Math.max(left + 2, at(value))); document.roundedRect(mark - 1.75, top - 2.5, 3.5, 12, 1.5).lineWidth(0.6).fillAndStroke('#2f262b', '#ffffff');
  const digits = key === 'waistHipRatio' ? 2 : key === 'ecwRatio' ? 3 : 0; document.font('Helvetica').fontSize(7).fillColor(tones.neutral.text);
  for (const [limit] of scale.zonas.slice(0, -1)) document.text(Number.isInteger(limit) ? String(limit) : limit.toFixed(digits || 1), at(limit) - 15, top + 10, { width: 30, align: 'center', lineBreak: false });
  document.text(scale.referencia, left, top + 20, { lineBreak: false });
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
function segmentBars(document: PDFKit.PDFDocument, values: Values) {
  const rows = segmentsIn(values); const height = 24 + rows.length * 23; const y = document.y;
  document.roundedRect(LEFT, y, WIDTH, height, 7).fill(tones.neutral.fill);
  document.circle(LEFT + 14, y + 12, 3).fill(MUSCLE); document.circle(LEFT + 70, y + 12, 3).fill(FAT);
  document.font('Helvetica').fontSize(8).fillColor(colors.muted).text('Músculo', LEFT + 20, y + 8.5, { lineBreak: false }); document.text('Grasa', LEFT + 76, y + 8.5, { lineBreak: false });
  const x = LEFT + 92; const w = 262;
  rows.forEach(([label, key], index) => {
    const top = y + 22 + index * 23;
    document.font('Helvetica-Bold').fontSize(8).fillColor(colors.ink).text(label, LEFT + 10, top + 2, { lineBreak: false });
    if (has(values, `${key}EcwRatio`)) document.font('Helvetica').fontSize(7).fillColor(colors.muted).text(`ECW ${Number(values[`${key}EcwRatio`]).toFixed(3)}`, LEFT + 10, top + 12, { lineBreak: false });
    for (const [suffix, color, text, line] of [['LeanKg', MUSCLE, '#6d28d9', 0], ['FatKg', FAT, '#92400e', 1]] as const) {
      if (!has(values, `${key}${suffix}`)) continue;
      const top2 = top + line * 10; const value = Number(values[`${key}${suffix}`]); const most = Math.max(...rows.map(([, other]) => Number(values[`${other}${suffix}`]) || 0), 0.1);
      document.roundedRect(x, top2 + 1, w, 6, 3).fill('#e9e3e7'); document.roundedRect(x, top2 + 1, Math.max(6, value / most * w), 6, 3).fill(color);
      document.font('Helvetica-Bold').fontSize(8).fillColor(text).text(weightText(value, 2), x + w + 6, top2, { width: 48, align: 'right', lineBreak: false });
      const share = suffix === 'FatKg' ? ['FatPercent', '% del estándar'] : has(values, `${key}LeanPercentIdeal`) ? ['LeanPercentIdeal', '% del ideal'] : ['LeanPercentCurrent', '% del peso actual'];
      if (has(values, `${key}${share[0]}`)) document.font('Helvetica').fillColor(colors.muted).text(`${Number(values[`${key}${share[0]}`]).toFixed(0)}${share[1]}`, x + w + 62, top2, { lineBreak: false });
    }
  });
  document.y = y + height + 4;
}
const waterKeys = ['totalBodyWaterL', 'intracellularWaterL', 'extracellularWaterL'];
// Agua, segmentos y demás datos de una medición.
function details(document: PDFKit.PDFDocument, values: Values, keys: string[], withSegments: boolean, reader: Reader) {
  const water = waterKeys.filter(key => keys.includes(key)); const rest = keys.filter(key => !waterKeys.includes(key) && key !== 'ecwRatio');
  if (water.length || keys.includes('ecwRatio')) {
    const ecw = keys.includes('ecwRatio'); heading(document, 'Hidratación', ecw ? 80 : 50);
    if (!ecw) cards(document, water, 3, 42, (key, x, y, width) => valueCard(document, key, values, undefined, x, y, width));
    else cards(document, water.length ? ['ecwRatio', 'water'] : ['ecwRatio'], 2, 72, (key, x, y, width) => {
      if (key === 'ecwRatio') { indicator(document, key, values, undefined, reader, x, y, width); return; }
      document.roundedRect(x, y, width, 72, 7).fill(tones.neutral.fill);
      water.forEach((name, index) => {
        document.font('Helvetica').fontSize(8.5).fillColor(colors.muted).text(metrics[name][0], x + 10, y + 11 + index * 20, { lineBreak: false });
        document.font('Helvetica-Bold').fontSize(11).fillColor(colors.ink).text(show(values, name), x + 10, y + 9 + index * 20, { width: width - 20, align: 'right', lineBreak: false });
      });
    });
  }
  if (withSegments) { heading(document, 'Análisis por segmento', 28 + segmentsIn(values).length * 23); segmentBars(document, values); }
  if (rest.length) { heading(document, 'Más datos', Math.ceil(rest.length / 3) * 15); extraGrid(document, values, rest); }
}
// Lo que la última medición no trae, de la anterior más reciente que sí lo tenga.
export function olderData(readings: ReportReading[]) {
  const latest = readings[readings.length - 1]; const previous = readings.slice(0, -1).reverse();
  const blocks = previous.map(reading => ({ reading, keys: [] as string[], segments: false }));
  for (const key of extraKeys) if (!has(latest.values, key)) blocks.find(block => has(block.reading.values, key))?.keys.push(key);
  if (!segmentsIn(latest.values).length) { const block = blocks.find(item => segmentsIn(item.reading.values).length); if (block) block.segments = true; }
  return blocks.filter(block => block.keys.length || block.segments);
}

function trendCard(document: PDFKit.PDFDocument, key: string, readings: ReportReading[], x: number, y: number, width: number) {
  const known = readings.filter(reading => has(reading.values, key)); const points = known.map(reading => ({ t: new Date(reading.testedAt).getTime(), v: Number(reading.values[key]) }));
  const change = changeOf(key, known[known.length - 1].values, known[0].values)!; const stroke = change.tone === 'good' ? '#14b8a6' : change.tone === 'bad' ? '#f43f5e' : '#8d7f86';
  const [min, max] = [Math.min(...points.map(p => p.v)), Math.max(...points.map(p => p.v))]; const [start, end] = [points[0].t, points[points.length - 1].t];
  const at = (p: { t: number; v: number }) => [x + 12 + ((p.t - start) / ((end - start) || 1)) * (width - 24), y + (max === min ? 31 : 39 - ((p.v - min) / (max - min)) * 16)] as const;
  document.roundedRect(x, y, width, 58, 7).fill(tones.neutral.fill);
  document.font('Helvetica').fontSize(8).fillColor(colors.muted).text(metrics[key][0], x + 10, y + 7, { lineBreak: false }); changeText(document, change, x + width - 10, y + 7);
  points.forEach((p, i) => { const [px, py] = at(p); if (i) document.lineTo(px, py); else document.moveTo(px, py); });
  document.lineWidth(1.5).stroke(stroke); points.forEach(p => { const [px, py] = at(p); document.circle(px, py, 2.2).fill(stroke); });
  document.font('Helvetica').fontSize(8).fillColor(colors.ink).text(show(known[0].values, key), x + 10, y + 46, { lineBreak: false });
  document.font('Helvetica-Bold').text(show(known[known.length - 1].values, key), x + 10, y + 46, { width: width - 20, align: 'right', lineBreak: false });
}
function historyTable(document: PDFKit.PDFDocument, readings: ReportReading[], sex: Sex, ageAt: (iso: string) => number | null) {
  const columns = [['weightKg', 'Peso'], ['skeletalMuscleMassKg', 'Músculo'], ['percentBodyFat', 'Grasa'], ['bodyFatMassKg', 'Masa grasa'], ['bmi', 'IMC'], ['visceralFatLevel', 'Visceral'], ['waistHipRatio', 'Cint.-cad.'], ['ecwRatio', 'ECW'], ['inBodyScore', 'Score']].filter(([key]) => readings.some(reading => has(reading.values, key)));
  const width = (WIDTH - 124) / columns.length;
  const head = () => { const y = document.y; document.font('Helvetica-Bold').fontSize(7.5).fillColor(colors.muted).text('Fecha', LEFT + 4, y, { lineBreak: false }); document.text('Equipo', LEFT + 62, y, { lineBreak: false }); columns.forEach(([, label], i) => document.text(label, LEFT + 124 + i * width, y, { width: width - 4, align: 'right', lineBreak: false })); document.y = y + 13; };
  head();
  readings.forEach((reading, index) => {
    const pages = document.bufferedPageRange().count; ensureSpace(document, 17, TITLE); if (document.bufferedPageRange().count > pages) head();
    const y = document.y; const last = index === readings.length - 1;
    if (last) document.rect(LEFT, y, WIDTH, 17).fill(tones.good.fill); document.moveTo(LEFT, y).lineTo(LEFT + WIDTH, y).lineWidth(0.5).stroke(colors.line);
    document.font(last ? 'Helvetica-Bold' : 'Helvetica').fontSize(8).fillColor(colors.ink).text(fechaDmy(new Date(reading.testedAt)), LEFT + 4, y + 5, { lineBreak: false }); document.text(device(reading.device), LEFT + 62, y + 5, { width: 60, height: 9, ellipsis: true });
    columns.forEach(([key], i) => {
      const judged = (key === 'ecwRatio' || rangeKeys.includes(key)) && has(reading.values, key); const tone = judged ? classify(key, Number(reading.values[key]), sex, ageAt(reading.testedAt)).tone : null;
      document.font(tone || last ? 'Helvetica-Bold' : 'Helvetica').fillColor(tone ? toneOf(tone).text : colors.ink).text(show(reading.values, key), LEFT + 124 + i * width, y + 5, { width: width - 4, align: 'right', lineBreak: false });
    });
    document.y = y + 17;
  });
  document.y += 4;
}

export function bodyCompositionPdf(snapshot: ReportSnapshot, notes: ReportNotes, issuedAt: Date, unit: WeightUnit = 'kg') {
  const { sex } = snapshot; const readings = snapshot.readings.map(reading => (doubtfulHeight(reading.values) ? { ...reading, values: { ...reading.values, heightCm: null } } : reading)); const current = readings[readings.length - 1]; const { values } = current; const age = ageOn(snapshot.birthDate, current.testedAt);
  // La del expediente; si falta, la última que haya leído un InBody.
  const height = snapshot.heightCm ?? readings.slice().reverse().find(reading => has(reading.values, 'heightCm'))?.values.heightCm;
  // Se compara contra otro día: dos mediciones seguidas sólo muestran la variación de la balanza.
  const dayOf = (reading: ReportReading) => fechaDmy(new Date(reading.testedAt)); const before = readings.slice().reverse().find(reading => dayOf(reading) !== dayOf(current));
  return pdfBuffer(document => inUnit(unit, () => {
    brandHeader(document, TITLE, `Medición del ${when(current.testedAt)} · ${device(current.device)}`);
    const person = [sex ? (sex === 'female' ? 'Mujer' : 'Hombre') : '', age === null ? '' : `${age} ${age === 1 ? 'año' : 'años'}`, height ? `${Number(height)} cm` : ''].filter(Boolean).join(' · ');
    const top = document.y; const previous = before?.values; const reader = { sex, age };
    document.roundedRect(LEFT, top, WIDTH, 48, 8).fill(document.linearGradient(LEFT, top, LEFT + WIDTH, top + 48).stop(0, '#3f2f38').stop(1, '#7a4f64'));
    document.font('Helvetica-Bold').fontSize(13).fillColor('#ffffff').text(printable(snapshot.client), LEFT + 14, top + 11, { width: 380, height: 16, ellipsis: true });
    document.font('Helvetica').fontSize(8.5).fillColor('#f1e3e9').text([person, `Entrenadora: ${printable(snapshot.trainer)}`].filter(Boolean).join(' · '), LEFT + 14, top + 29, { width: 380, height: 11, ellipsis: true });
    if (has(values, 'inBodyScore')) {
      document.font('Helvetica-Bold').fontSize(20).fillColor('#ffffff').text(show(values, 'inBodyScore'), LEFT + WIDTH - 114, top + 8, { width: 100, align: 'right', lineBreak: false });
      document.font('Helvetica').fontSize(8).fillColor('#f1e3e9').text('InBody Score', LEFT + WIDTH - 114, top + 31, { width: 100, align: 'right', lineBreak: false });
    }
    document.y = top + 52;
    const main = ['weightKg', 'skeletalMuscleMassKg', 'percentBodyFat', 'bodyFatMassKg', 'softLeanMassKg', 'basalMetabolicRateKcal'].filter(key => has(values, key));
    heading(document, 'Composición corporal', 50, before ? `Cambios contra la medición del ${dayOf(before)}. Verde, mejora; rojo, retrocede.` : readings.length > 1 ? 'Todas las mediciones son del mismo día: los cambios aparecen con la de otro día.' : 'Medición inicial: la evolución aparece a partir de la segunda.');
    cards(document, main, 3, 42, (key, x, y, width) => valueCard(document, key, values, previous, x, y, width));

    const ranged = rangeKeys.filter(key => has(values, key));
    if (ranged.length) { heading(document, 'Indicadores', 80); cards(document, ranged, 2, 72, (key, x, y, width) => indicator(document, key, values, previous, reader, x, y, width)); }
    const balance = [['upperBalanceCode', 'Superior'], ['lowerBalanceCode', 'Inferior'], ['upperLowerBalanceCode', 'Superior-inferior']].filter(([key]) => has(values, key)).map(([key, label]) => `${label}: ${Number(values[key]) === 0 ? 'equilibrado' : `código ${Number(values[key])}`}`);
    if (has(values, 'legMuscleLevel')) balance.push(`Músculo de piernas: nivel ${show(values, 'legMuscleLevel')}`);
    if (balance.length) { heading(document, 'Equilibrio y piernas', 16); document.font('Helvetica').fontSize(9).fillColor(colors.ink).text(balance.join('   ·   '), LEFT, document.y, { width: WIDTH }); document.y += 2; }

    if (readings.length > 1) {
      const drawn = ['weightKg', 'skeletalMuscleMassKg', 'percentBodyFat', 'bodyFatMassKg', 'visceralFatLevel', 'inBodyScore'].filter(key => { const known = readings.filter(reading => has(reading.values, key)); return known.length > 0 && dayOf(known[0]) !== dayOf(known[known.length - 1]); });
      const devices = [...new Set(readings.map(reading => device(reading.device)))];
      if (drawn.length) { heading(document, `Tendencia desde el ${fechaDmy(new Date(readings[0].testedAt))}`, Math.ceil(drawn.length / 3) * 66 - GAP, `${readings.length} mediciones`); cards(document, drawn, 3, 58, (key, x, y, width) => trendCard(document, key, readings, x, y, width)); }
      heading(document, 'Evolución completa', 13 + Math.min(readings.length, 6) * 17); historyTable(document, readings, sex, iso => ageOn(snapshot.birthDate, iso));
      if (devices.length > 1) { ensureSpace(document, 12, TITLE); document.font('Helvetica').fontSize(8).fillColor(colors.muted).text(`Medido con equipos distintos (${devices.join(', ')}): una parte del cambio puede deberse al equipo.`, LEFT, document.y, { width: WIDTH }); }
    }

    details(document, values, extraKeys.filter(key => has(values, key) && !main.includes(key)), segmentsIn(values).length > 0, reader);
    for (const block of olderData(readings)) {
      ensureSpace(document, 110, TITLE);
      heading(document, `${device(block.reading.device)} · ${fechaDmy(new Date(block.reading.testedAt))}`, 0, 'Datos que la medición más reciente no trae.');
      details(document, block.reading.values, block.keys, block.segments, reader);
    }
    document.y += 6;

    for (const [title, body] of [['Observaciones', printable(notes.observations)], ['Objetivos', printable(notes.goals)]]) {
      if (!body) continue;
      heading(document, title, 26);
      for (const paragraph of body.split('\n')) {
        document.font('Helvetica').fontSize(9.5);
        ensureSpace(document, document.heightOfString(paragraph || ' ', { width: WIDTH, lineGap: 2 }), TITLE);
        document.font('Helvetica').fontSize(9.5).fillColor(colors.ink).text(paragraph || ' ', LEFT, document.y, { width: WIDTH, lineGap: 2 });
      }
      document.y += 6;
    }
    if (notes.nextEvaluation) heading(document, 'Próxima evaluación', 0, fechaDmy(notes.nextEvaluation));
    ensureSpace(document, 24, TITLE);
    document.font('Helvetica').fontSize(7.5).fillColor(colors.muted).text(`Mediciones: ${device(current.device)}. Emitido el ${fechaDmy(issuedAt)}. Referencias generales para adultos; este informe no es un diagnóstico médico.`, LEFT, document.y + 6, { width: WIDTH });
  }), issuedAt);
}
