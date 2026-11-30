/**
 * A schedule change is a reprogramming when the start instant changes.
 * Keeping this predicate shared prevents the application PATCH and the Google
 * Calendar pull from disagreeing about a move made only by changing the hour.
 */
import type { TransactionSql } from 'postgres';

export function scheduleWasMoved(previousStartsAt: Date | string, nextStartsAt: Date | string): boolean {
  return new Date(previousStartsAt).getTime() !== new Date(nextStartsAt).getTime();
}

type MoveOptions = {
  startsAt: Date | string;
  durationMinutes: number;
  mode?: string;
  notes?: string | null;
  clientId?: string;
};

// La operación que mueve una sesión (y la anota como reprogramada) vive aquí
// para que PATCH y Google hagan exactamente lo mismo. El lock de la fila hace que
// dos pulls simultáneos no la muevan dos veces.
export async function moveSessionInTransaction(transaction: TransactionSql, sessionId: string, options: MoveOptions) {
  const [actual] = await transaction`
    SELECT * FROM sessions WHERE id = ${sessionId} FOR UPDATE
  `;
  if (!actual || actual.status === 'cancelled') return null;
  const moved = scheduleWasMoved(actual.starts_at, options.startsAt);
  if (!moved) {
    const [updated] = await transaction`
      UPDATE sessions SET duration_minutes = ${options.durationMinutes},
        mode = COALESCE(${options.mode ?? null}, mode),
        notes = CASE WHEN ${options.notes === undefined} THEN notes ELSE ${options.notes ?? null} END,
        client_id = COALESCE(${options.clientId ?? null}, client_id),
        updated_at = now()
      WHERE id = ${sessionId}
      RETURNING *
    `;
    return { session: updated, moved: false };
  }

  const [updated] = await transaction`
    UPDATE sessions SET starts_at = ${options.startsAt}, duration_minutes = ${options.durationMinutes},
      mode = COALESCE(${options.mode ?? null}, mode),
      notes = CASE WHEN ${options.notes === undefined} THEN notes ELSE ${options.notes ?? null} END,
      client_id = COALESCE(${options.clientId ?? null}, client_id),
      updated_at = now()
    WHERE id = ${sessionId}
    RETURNING *
  `;
  await transaction`
    INSERT INTO session_reschedules (session_id, client_id, from_starts_at, to_starts_at, origin)
    VALUES (${sessionId}, ${actual.client_id}, ${actual.starts_at}, ${updated.starts_at}, 'moved')
  `;
  return { session: updated, moved: true };
}
