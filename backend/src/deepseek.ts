// Cliente único de DeepSeek: la petición, los errores y la lectura del JSON que
// devuelve el modelo. Lo usan las rutinas con IA y el análisis InBody.
import { config } from './config.js';

export const deepseekReady = Boolean(config.DEEPSEEK_API_KEY);

type Eleccion = { finish_reason?: string; message?: { content?: unknown } };

function errorDeDeepSeek(payload: unknown, status: number) {
  const cuerpo = payload as { error?: string | { message?: string } };
  if (status === 401 || status === 403) return new Error('La clave de DeepSeek no es válida o no tiene acceso al modelo');
  const mensaje = typeof cuerpo?.error === 'string' ? cuerpo.error : cuerpo?.error?.message;
  return new Error(mensaje || `DeepSeek respondió ${status}`);
}

// Llama a /chat/completions y devuelve el contenido del primer mensaje.
export async function deepseekChat(body: Record<string, unknown>): Promise<unknown> {
  if (!deepseekReady) throw new Error('Falta configurar la clave de DeepSeek');
  const respuesta = await fetch('https://api.deepseek.com/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.DEEPSEEK_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(90000)
  });
  const payload = await respuesta.json().catch(() => ({}));
  if (!respuesta.ok) throw errorDeDeepSeek(payload, respuesta.status);
  const eleccion = (payload as { choices?: Eleccion[] }).choices?.[0];
  if (!eleccion?.message?.content && eleccion?.finish_reason === 'length') {
    throw new Error('El modelo agotó el presupuesto de tokens antes de escribir la respuesta');
  }
  return eleccion?.message?.content;
}

// El modelo a veces envuelve el JSON en un bloque de código (```json … ```) o le
// pone texto alrededor: se toma lo que hay entre la primera { y la última }.
export function jsonFromModel(value: unknown, mensajeSiFalla = 'El modelo no devolvió resultados estructurados'): Record<string, unknown> {
  if (typeof value === 'object' && value !== null) return value as Record<string, unknown>;
  const text = String(value ?? '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const start = text.indexOf('{'); const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error(mensajeSiFalla);
  try { return JSON.parse(text.slice(start, end + 1)); } catch { throw new Error(mensajeSiFalla); }
}
