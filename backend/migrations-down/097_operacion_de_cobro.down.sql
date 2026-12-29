DROP INDEX IF EXISTS billing_payments_operation_idx;
ALTER TABLE billing_payments DROP COLUMN IF EXISTS operation_hash, DROP COLUMN IF EXISTS operation_id;
