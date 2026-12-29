-- Cada formulario de cobro lleva un identificador de operación (v395): reintentar el mismo envío devuelve el cobro ya guardado en vez de crear otro.
-- Los cobros anteriores quedan sin identificador. operation_hash guarda la huella de los datos para rechazar el mismo identificador con datos distintos.
ALTER TABLE billing_payments ADD COLUMN IF NOT EXISTS operation_id uuid, ADD COLUMN IF NOT EXISTS operation_hash text;
CREATE UNIQUE INDEX IF NOT EXISTS billing_payments_operation_idx ON billing_payments (owner_id, operation_id) WHERE operation_id IS NOT NULL;
