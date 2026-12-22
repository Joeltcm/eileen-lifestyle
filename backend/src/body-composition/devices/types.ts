// Contrato de un adaptador de dispositivo. La lógica de negocio solo ve el
// resultado normalizado: nunca los nombres de columna del fabricante.

export type RowResult =
  | { ok: true; testedAt: string; deviceModel: string; values: Record<string, number>; warnings: string[] }
  | { ok: false; reason: string };

export type DeviceAdapter = {
  id: string;
  label: string;
  detect(headers: string[]): boolean;
  missingColumns(headers: string[]): string[];
  readRow(headers: string[], cells: string[]): RowResult;
};
