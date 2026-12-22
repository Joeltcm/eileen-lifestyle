// Dispositivos compatibles. Agregar uno nuevo es agregar un adaptador aquí;
// la importación, el historial y el informe no cambian.
import { inbodyH40Csv } from './inbody-h40-csv.js';
import type { DeviceAdapter } from './types.js';

export const deviceAdapters: DeviceAdapter[] = [inbodyH40Csv];

export function findDeviceAdapter(headers: string[]): DeviceAdapter | null {
  return deviceAdapters.find(adapter => adapter.detect(headers)) ?? null;
}
