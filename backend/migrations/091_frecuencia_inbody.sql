-- Cada cuántas semanas le toca InBody a este cliente. NULL = sin definir.
ALTER TABLE clients ADD COLUMN IF NOT EXISTS inbody_every_weeks smallint CHECK (inbody_every_weeks BETWEEN 1 AND 52);
