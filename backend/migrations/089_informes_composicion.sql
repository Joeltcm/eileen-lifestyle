-- Informes de composición corporal (v374). Uno por medición: guardarlo otra vez
-- lo actualiza. `snapshot` congela los valores con los que se emitió, así que el
-- PDF no cambia aunque después se importen o corrijan mediciones.
-- El cliente sólo lo ve en su portal si shared_at tiene fecha.
CREATE TABLE IF NOT EXISTS body_measurement_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  assessment_id uuid NOT NULL UNIQUE REFERENCES inbody_assessments(id) ON DELETE CASCADE,
  snapshot jsonb NOT NULL,
  observations text NOT NULL DEFAULT '',
  goals text NOT NULL DEFAULT '',
  next_evaluation date,
  shared_at timestamptz,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS body_measurement_reports_client_idx ON body_measurement_reports (client_id);
