const TIME_ZONE = 'America/Panama';

function datePartsInPanama(value: Date): Record<string, string> {
  return Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: TIME_ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(value)
      .filter(part => ['year', 'month', 'day'].includes(part.type))
      .map(part => [part.type, part.value])
  );
}

/** Fecha calendario del negocio, evaluada en el momento de la llamada. */
export function fechaDeNegocioPanama(value = new Date()): string {
  const { year, month, day } = datePartsInPanama(value);
  return `${year}-${month}-${day}`;
}

/** Fecha de negocio desplazada por días calendario, sin depender de UTC. */
export function fechaPanamaDiasAtras(days: number, value = new Date()): string {
  const [year, month, day] = fechaDeNegocioPanama(value).split('-').map(Number);
  const calendario = new Date(Date.UTC(year, month - 1, day, 12));
  calendario.setUTCDate(calendario.getUTCDate() - days);
  return fechaDeNegocioPanama(calendario);
}

/** Hora del día (0-23) en Panamá, evaluada en el momento de la llamada. */
export function horaDeNegocioPanama(value = new Date()): number {
  const hora = new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, hour: 'numeric', hour12: false }).format(value);
  return Number(hora) % 24;
}

/**
 * Día civil de negocio (aaaa-mm-dd). Postgres entrega las columnas DATE como
 * medianoche UTC: eso es un día civil y se toma tal cual. Cualquier otro
 * instante se convierte al día de Panamá.
 */
export function diaDeNegocio(value: Date | string): string {
  if (value instanceof Date) {
    const medianocheUtc = value.getUTCHours() === 0 && value.getUTCMinutes() === 0 && value.getUTCSeconds() === 0 && value.getUTCMilliseconds() === 0;
    return medianocheUtc ? value.toISOString().slice(0, 10) : fechaDeNegocioPanama(value);
  }
  const texto = String(value);
  if (!/[T ]\d{2}:\d{2}/.test(texto) || /T00:00(:00(\.000)?)?Z$/.test(texto)) return texto.slice(0, 10);
  return fechaDeNegocioPanama(new Date(texto));
}

/** Mediodía de Panamá del día civil de la fecha, como instante. */
export function mediodiaEnPanama(fecha: Date | string): Date {
  return new Date(`${diaDeNegocio(fecha)}T12:00:00-05:00`);
}

/**
 * Fecha para MOSTRAR: dd-mm-aaaa, siempre (convención del proyecto). Acepta
 * aaaa-mm-dd, una columna DATE (medianoche UTC = día civil) o un instante (se
 * lleva al día de Panamá). Vacía o ilegible devuelve `vacio`.
 */
export function fechaDmy(value: unknown, vacio = '-'): string {
  if (value === null || value === undefined || value === '') return vacio;
  const fecha = value instanceof Date ? value : String(value);
  if (fecha instanceof Date ? Number.isNaN(fecha.getTime()) : !/^\d{4}-\d{2}-\d{2}/.test(fecha) && Number.isNaN(Date.parse(fecha))) return vacio;
  const [y, m, d] = diaDeNegocio(fecha).split('-');
  return `${d}-${m}-${y}`;
}
