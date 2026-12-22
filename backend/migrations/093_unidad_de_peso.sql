-- En qué unidad se le muestran los pesos a este cliente. Las mediciones se
-- guardan siempre en kilogramos: esto sólo cambia cómo se leen.
ALTER TABLE clients ADD COLUMN IF NOT EXISTS weight_unit text NOT NULL DEFAULT 'kg' CHECK (weight_unit IN ('kg', 'lb'));
