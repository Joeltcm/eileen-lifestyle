// Dice qué hay que corregir cuando el servidor rechaza una rutina, en vez de un «Datos inválidos» sin pista.
import type { ZodError } from 'zod';

const camposEjercicio: Record<string, string> = { name: 'nombre', sets: 'series', reps: 'repeticiones / tiempo', weight: 'peso', notes: 'notas', block: 'bloque', rounds: 'rondas' };
const camposRutina: Record<string, string> = { title: 'nombre de la rutina', description: 'descripción', sessionsPerWeek: 'sesiones por semana', startsOn: 'disponible desde', dueOn: 'fecha límite', maxUses: 'veces que puede usarla', exercises: 'ejercicios' };

function motivo(issue: ZodError['issues'][number]) {
  const texto = 'origin' in issue && issue.origin === 'string';
  if (issue.code === 'too_big') return texto ? `es muy largo, el máximo es ${issue.maximum} caracteres` : `el máximo es ${issue.maximum}`;
  if (issue.code === 'too_small') return texto ? `debe tener al menos ${issue.minimum} caracteres` : `el mínimo es ${issue.minimum}`;
  return 'el valor no es válido';
}

export function mensajeDeRutinaInvalida(error: ZodError, cuerpo: unknown): string | null {
  const issue = error.issues[0]; if (!issue) return null;
  const [raiz, posicion, campo] = issue.path;
  if (raiz === 'exercises' && typeof posicion === 'number') {
    const lista = (cuerpo as { exercises?: Array<{ name?: unknown }> } | null)?.exercises;
    const nombre = String(lista?.[posicion]?.name ?? '').slice(0, 60);
    return `Revisa el ejercicio ${posicion + 1}${nombre ? ` («${nombre}»)` : ''}, ${camposEjercicio[String(campo)] ?? 'datos'}: ${motivo(issue)}.`;
  }
  const etiqueta = camposRutina[String(raiz)];
  return etiqueta ? `Revisa «${etiqueta}»: ${motivo(issue)}.` : null;
}
