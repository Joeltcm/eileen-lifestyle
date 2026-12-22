-- Perfil de prueba: portal completo para probar la aplicación, sin plan ni dinero.
ALTER TABLE clients DROP CONSTRAINT IF EXISTS clients_service_mode_check;
ALTER TABLE clients ADD CONSTRAINT clients_service_mode_check
  CHECK (service_mode IN ('standard', 'demo', 'test'));
ALTER TABLE clients DROP CONSTRAINT IF EXISTS clients_prueba_sin_plan;
ALTER TABLE clients ADD CONSTRAINT clients_prueba_sin_plan
  CHECK (service_mode <> 'test' OR (plan_id IS NULL AND billing_model = 'single' AND standard_price = 0));

-- La facturación no conoce este tipo de perfil: la base de datos rechaza
-- cualquier documento suyo, venga de la pantalla que venga.
CREATE OR REPLACE FUNCTION rechazar_cobro_de_prueba() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM clients
    WHERE service_mode = 'test'
      AND id::text IN (to_jsonb(NEW)->>'payer_client_id', to_jsonb(NEW)->>'beneficiary_client_id')
  ) THEN
    RAISE EXCEPTION 'Los perfiles de prueba no admiten facturas, pagos ni conceptos a facturar.' USING ERRCODE = 'PRU01';
  END IF;
  RETURN NEW;
END $$;

DO $$
DECLARE tabla text;
BEGIN
  FOREACH tabla IN ARRAY ARRAY['billing_subscriptions', 'billing_invoices', 'billing_invoice_lines', 'billing_payments'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS sin_perfiles_de_prueba ON %I', tabla);
    EXECUTE format('CREATE TRIGGER sin_perfiles_de_prueba BEFORE INSERT ON %I FOR EACH ROW EXECUTE FUNCTION rechazar_cobro_de_prueba()', tabla);
  END LOOP;
END $$;
