// Usos de una rutina asignada: cuántas veces se inició, si queda algo en curso y qué puede ver el cliente.
// Es la única cuenta: la usan el enlace, el portal, el expediente y la campanita.
import type { TransactionSql } from 'postgres';

export type RoutineRun = { id: string; routineId: string; completedOn: string; runNumber: number; startedAt: string };
export type RoutineUses = {
  max: number | null; used: number; left: number | null;
  /** Iniciada y sin terminar, todavía dentro de su día: se continúa sin gastar otro uso. */
  active: RoutineRun | null;
  /** Iniciada otro día y nunca marcada: se puede confirmar, no volver a ver. */
  pending: RoutineRun | null;
  completedToday: boolean;
  /** Los ejercicios solo viajan al teléfono cuando esto es cierto. */
  visible: boolean;
};
// Quien empieza cerca de medianoche no pierde su entrenamiento al cambiar el día.
const HORAS_EN_CURSO = 6;

type Fila = { id: string; routine_id: string; completed_on: string; run_number: number; started_at: string | Date; closed: boolean };
const enCurso = (fila: Fila, today: string) => fila.completed_on === today || Date.now() - new Date(fila.started_at).getTime() < HORAS_EN_CURSO * 3600_000;

export function summarizeUses(max: number | null, rows: Fila[], today: string): RoutineUses {
  const ordered = [...rows].sort((a, b) => new Date(a.started_at).getTime() - new Date(b.started_at).getTime());
  const last = ordered[ordered.length - 1];
  const open = last && !last.closed ? { id: last.id, routineId: last.routine_id, completedOn: last.completed_on, runNumber: Number(last.run_number), startedAt: new Date(last.started_at).toISOString() } : null;
  const active = open && enCurso(last, today) ? open : null;
  return {
    max, used: rows.length, left: max == null ? null : Math.max(0, max - rows.length),
    active, pending: open && !active ? open : null,
    completedToday: rows.some(row => row.closed && row.completed_on === today),
    visible: max == null || Boolean(active)
  };
}

/** Estado de varias asignaciones a la vez, en una sola consulta. */
export async function routineUsesByAssignment(db: TransactionSql, assignmentIds: string[], today: string): Promise<Map<string, RoutineUses>> {
  if (!assignmentIds.length) return new Map();
  const assignments = await db`SELECT id::text AS id, max_uses FROM routine_assignments WHERE id = ANY(${assignmentIds}::uuid[])`;
  const rows = await db`
    SELECT ts.id::text AS id, ts.routine_id::text AS routine_id, ts.assignment_id::text AS assignment_id, ts.completed_on::text AS completed_on, ts.run_number, ts.started_at,
      (rc.id IS NOT NULL AND (rc.completed_at IS NOT NULL OR rc.completion_percent >= 100)) AS closed
    FROM routine_timer_sessions ts
    LEFT JOIN routine_completions rc ON rc.routine_id = ts.routine_id AND rc.client_id = ts.client_id AND rc.completed_on = ts.completed_on AND rc.run_number = ts.run_number
    WHERE ts.assignment_id = ANY(${assignmentIds}::uuid[])` as unknown as (Fila & { assignment_id: string })[];
  return new Map(assignments.map(item => [String(item.id), summarizeUses(item.max_uses == null ? null : Number(item.max_uses), rows.filter(row => row.assignment_id === item.id), today)]));
}

export const SIN_LIMITE: RoutineUses = { max: null, used: 0, left: null, active: null, pending: null, completedToday: false, visible: true };

export async function routineUses(db: TransactionSql, assignmentId: string | null | undefined, today: string): Promise<RoutineUses> {
  if (!assignmentId) return SIN_LIMITE;
  return (await routineUsesByAssignment(db, [String(assignmentId)], today)).get(String(assignmentId)) ?? SIN_LIMITE;
}

/** Lo que viaja al cliente: sin identificadores internos. */
export const publicUses = (uses: RoutineUses) => ({
  max: uses.max, used: uses.used, left: uses.left, visible: uses.visible, completedToday: uses.completedToday,
  active: uses.active && { startedAt: uses.active.startedAt, runNumber: uses.active.runNumber },
  pending: uses.pending && { completedOn: uses.pending.completedOn }
});

/** Fuera de una ejecución en curso los ejercicios no salen del servidor: ni sus nombres, que bastan para abrir los videos del catálogo. */
export const exercisesForClient = (exercises: unknown, uses: RoutineUses): unknown[] => uses.visible && Array.isArray(exercises) ? exercises : [];

/** Sin usos y sin nada en curso: tampoco viaja la descripción, que suele traer calentamiento e instrucciones. */
export const usesExhausted = (uses: RoutineUses) => uses.left === 0 && !uses.active;
