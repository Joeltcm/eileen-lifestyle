// Dinero en un solo sitio: centavos enteros para sumar y restar sin errores de
// coma flotante, saldo que nunca baja de cero (un sobrepago no deja saldo negativo)
// y el formato de moneda que ve la usuaria ($1,234.00).

const formato = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

export const centavos = (value: unknown) => Math.round(Number(value ?? 0) * 100);
export const desdeCentavos = (value: number) => value / 100;

// Saldo pendiente: total menos pagado, en centavos, con mínimo cero.
export const saldoPendiente = (total: unknown, pagado: unknown) => desdeCentavos(Math.max(0, centavos(total) - centavos(pagado)));

// Redondea un importe a centavos (p. ej. un precio por clase calculado).
export const redondearDinero = (value: unknown) => desdeCentavos(centavos(value));

export const dinero = (value: unknown) => formato.format(Number(value || 0));
