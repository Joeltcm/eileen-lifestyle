import { inflateSync } from 'node:zlib';

// PDFKit usa Helvetica/WinAnsi. Inspeccionamos los operandos hexadecimales de
// sus streams de texto: no dependemos de una instalación externa en CI.
export function pdfText(bytes) {
  const source = bytes.toString('latin1'); let text = '';
  for (const match of source.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    let stream; try { stream = inflateSync(Buffer.from(match[1], 'latin1')).toString('latin1'); } catch { continue; }
    for (const operand of stream.matchAll(/<([0-9a-f]+)>/gi)) text += Buffer.from(operand[1], 'hex').toString('latin1');
  }
  return text.replace(/\s+/g, ' ');
}
