-- Composición corporal (InBody H40 por CSV) — Fase 1.
--
-- Solo suma: las 6 mediciones existentes (lectura con IA) siguen intactas y
-- quedan marcadas como source = 'ai_document'.
--
-- 1) Borrado suave: «Eliminar» deja la medición en la papelera y se puede
--    restaurar. Por eso la unicidad por fecha pasa a índice parcial: una fecha
--    borrada puede volver a importarse.
-- 2) Cada importación CSV queda registrada (archivo, huella sha256, conteos y
--    detalle por fila) para poder explicar después de dónde vino cada dato.

ALTER TABLE inbody_assessments
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'ai_document'
    CHECK (source IN ('ai_document', 'csv', 'manual')),
  ADD COLUMN IF NOT EXISTS import_id uuid,
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz,
  ADD COLUMN IF NOT EXISTS deleted_by uuid,
  ADD COLUMN IF NOT EXISTS delete_reason text;

ALTER TABLE inbody_assessments DROP CONSTRAINT IF EXISTS inbody_assessments_client_id_tested_at_key;
CREATE UNIQUE INDEX IF NOT EXISTS inbody_assessments_vivas_fecha_idx
  ON inbody_assessments (client_id, tested_at) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS body_measurement_imports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_id uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  device_id text NOT NULL,
  file_name text NOT NULL,
  file_sha256 text NOT NULL CHECK (file_sha256 ~ '^[0-9a-f]{64}$'),
  counts jsonb NOT NULL DEFAULT '{}'::jsonb,
  detail jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS body_measurement_imports_client_idx ON body_measurement_imports (client_id, created_at DESC);

ALTER TABLE inbody_assessments
  ADD CONSTRAINT inbody_assessments_import_fkey FOREIGN KEY (import_id)
  REFERENCES body_measurement_imports(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS inbody_assessments_import_idx ON inbody_assessments (import_id) WHERE import_id IS NOT NULL;
