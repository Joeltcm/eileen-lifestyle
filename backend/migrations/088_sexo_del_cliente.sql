-- Sexo del cliente, opcional. Lo usa el análisis de composición corporal: los
-- rangos de % de grasa y de cintura-cadera son distintos en hombre y mujer.
-- Sin el dato, la app muestra el valor pero no lo clasifica.
ALTER TABLE clients ADD COLUMN IF NOT EXISTS sex text CHECK (sex IN ('female', 'male'));
