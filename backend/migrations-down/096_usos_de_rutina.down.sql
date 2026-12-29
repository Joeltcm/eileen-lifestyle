-- Quita el límite de usos: todas las rutinas vuelven a poder iniciarse sin límite. Los inicios registrados se conservan.
BEGIN;
DROP INDEX IF EXISTS routine_timer_sessions_assignment_idx;
ALTER TABLE routine_timer_sessions DROP COLUMN IF EXISTS assignment_id, DROP COLUMN IF EXISTS via_link;
ALTER TABLE routine_assignments DROP COLUMN IF EXISTS max_uses;
COMMIT;
