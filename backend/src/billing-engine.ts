// Estado operativo de la facturación.
//
// El generador del sistema anterior (cobros en `invoices` y saldos de clases en
// `session_packages`) se retiró del código el 29-11-2026: ya no hay bolsa de
// clases (D-14) y las facturas viven en las tablas billing_*. Queda una sola
// palanca, la del generador nuevo:
//
//   NEW_BILLING_GENERATION  on | shadow | off (por defecto on)
//
//   on      -> new          el generador escribe facturas
//   shadow  -> maintenance  no escribe; solo calcula (para revisar un plan)
//   off     -> maintenance  no escribe (respaldo, carga, conciliación)

export type NewGeneration = 'off' | 'shadow' | 'on';
export type BillingEngineState = 'new' | 'maintenance';

export interface BillingEngine {
  state: BillingEngineState;
  newGeneration: NewGeneration;
  newWrites: boolean;
  newComputes: boolean;
  message: string;
}

export function resolveBillingEngine(input: { next?: string } = {}): BillingEngine {
  const next: NewGeneration = input.next === 'shadow' || input.next === 'off' ? input.next : 'on';
  if (next === 'on') {
    return { state: 'new', newGeneration: next, newWrites: true, newComputes: true, message: 'Generador de facturas activo.' };
  }
  return {
    state: 'maintenance', newGeneration: next, newWrites: false, newComputes: next === 'shadow',
    message: next === 'shadow' ? 'Mantenimiento: el generador solo calcula.' : 'Mantenimiento: el generador no escribe.'
  };
}
