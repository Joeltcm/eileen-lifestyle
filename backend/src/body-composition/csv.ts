// Lector de CSV sin dependencias. Entiende comillas dobles (con "" dentro),
// BOM UTF-8 al inicio y separador coma o punto y coma (se decide por la
// cabecera). No interpreta números: eso lo hace cada adaptador de dispositivo.

export type CsvTable = { delimiter: ',' | ';'; headers: string[]; rows: string[][] };

export function parseCsv(text: string): CsvTable {
  const clean = text.replace(/^\uFEFF/, '');
  const firstLine = clean.split(/\r?\n/, 1)[0] ?? '';
  const delimiter: ',' | ';' = firstLine.split(';').length > firstLine.split(',').length ? ';' : ',';
  const records: string[][] = [];
  let field = '';
  let record: string[] = [];
  let quoted = false;
  for (let index = 0; index < clean.length; index += 1) {
    const char = clean[index];
    if (quoted) {
      if (char === '"') {
        if (clean[index + 1] === '"') { field += '"'; index += 1; } else { quoted = false; }
      } else {
        field += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === delimiter) {
      record.push(field); field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && clean[index + 1] === '\n') index += 1;
      record.push(field); records.push(record); record = []; field = '';
    } else {
      field += char;
    }
  }
  if (field !== '' || record.length) { record.push(field); records.push(record); }
  const nonEmpty = records.filter(cells => cells.some(cell => cell.trim() !== ''));
  const [headerRow = [], ...rows] = nonEmpty;
  return {
    delimiter,
    headers: headerRow.map(header => header.trim().normalize('NFC')),
    rows: rows.map(cells => cells.map(cell => cell.trim()))
  };
}
