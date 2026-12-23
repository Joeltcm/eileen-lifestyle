-- Clases a crédito marcadas DESPUÉS de facturar su ciclo. El aviso se calcula (clases cobrables menos cobradas);
-- aquí solo queda cuántas de esas clases ya se resolvieron, con factura aparte o sin cobrarlas.
CREATE TABLE IF NOT EXISTS credit_late_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  payer_client_id uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  beneficiary_client_id uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  cycle_start date NOT NULL,
  cycle_end date NOT NULL,
  classes integer NOT NULL CHECK (classes > 0),
  -- La factura con la que se cobraron. Si se anula, las clases vuelven a quedar pendientes.
  invoice_id uuid REFERENCES billing_invoices(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS credit_late_reviews_cycle_idx ON credit_late_reviews (owner_id, payer_client_id, beneficiary_client_id, cycle_start);
