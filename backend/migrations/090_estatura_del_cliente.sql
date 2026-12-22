-- Estatura del cliente en cm: es un dato que se configura por persona en la
-- balanza InBody. Opcional; sale en el análisis y en el informe.
ALTER TABLE clients ADD COLUMN IF NOT EXISTS height_cm numeric(4,1) CHECK (height_cm BETWEEN 80 AND 230);
