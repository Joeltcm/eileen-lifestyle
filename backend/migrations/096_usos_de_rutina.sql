-- Usos por rutina asignada (v392). Un uso es un INICIO registrado por el servidor, desde el enlace o desde el portal.
-- max_uses NULL = sin límite: así quedan las asignaciones que ya existían, para no cortarle a nadie una rutina que ya recibió.
ALTER TABLE routine_assignments ADD COLUMN IF NOT EXISTS max_uses smallint;
ALTER TABLE routine_assignments ADD CONSTRAINT routine_assignments_max_uses_check CHECK (max_uses IS NULL OR max_uses BETWEEN 1 AND 999);

-- El inicio queda ligado a la asignación que lo gastó. Los enlaces antiguos sin asignación vigente lo dejan vacío.
ALTER TABLE routine_timer_sessions
  ADD COLUMN IF NOT EXISTS assignment_id uuid REFERENCES routine_assignments(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS via_link boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS routine_timer_sessions_assignment_idx ON routine_timer_sessions(assignment_id) WHERE assignment_id IS NOT NULL;
