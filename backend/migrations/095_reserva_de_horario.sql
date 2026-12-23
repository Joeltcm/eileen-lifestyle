-- Reserva de horario: la persona se ausenta por ciclos completos, paga un porcentaje de lo suyo y conserva su horario.
-- No es una pausa: sigue activa, su horario sigue ocupado y su factura sale en el corte de siempre.
CREATE TABLE IF NOT EXISTS schedule_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_id uuid NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  -- Ciclos reservados: los que empiezan en [starts_on, ends_on). cuts guarda sus cortes, de starts_on a ends_on.
  starts_on date NOT NULL,
  ends_on date NOT NULL,
  cuts date[] NOT NULL,
  percent numeric(5, 2) NOT NULL DEFAULT 50 CHECK (percent > 0 AND percent <= 100),
  -- Si vuelve antes: desde este día sus clases son normales. El ciclo ya reservado se sigue cobrando al porcentaje.
  released_on date,
  cancelled_at timestamptz,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  CHECK (ends_on > starts_on)
);
CREATE INDEX IF NOT EXISTS schedule_reservations_client_idx ON schedule_reservations (client_id, starts_on);

-- Las clases tomadas durante la reserva se cobran en una factura posterior: aquí queda cuáles ya se cobraron.
ALTER TABLE billing_invoice_lines ADD COLUMN IF NOT EXISTS reservation_id uuid REFERENCES schedule_reservations(id) ON DELETE SET NULL;

-- El día de corte pertenece al ciclo que termina: se guarda el horario de (starts_on, ends_on].
CREATE OR REPLACE FUNCTION en_reserva_de_horario(persona uuid, dia date) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM schedule_reservations r WHERE r.client_id = persona AND r.cancelled_at IS NULL
    AND dia > r.starts_on AND dia <= r.ends_on AND (r.released_on IS NULL OR dia < r.released_on));
$$;

-- Toda clase que nazca o se mueva dentro de la reserva queda reservada (el horario fijo sigue creando clases cada día),
-- y la que se mueva fuera vuelve a ser normal.
CREATE OR REPLACE FUNCTION sesion_en_reserva_de_horario() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status <> 'scheduled' THEN RETURN NEW; END IF;
  IF en_reserva_de_horario(NEW.client_id, (NEW.starts_at AT TIME ZONE 'America/Panama')::date) THEN
    NEW.paused_hold := true;
  ELSIF TG_OP = 'UPDATE' AND OLD.paused_hold AND en_reserva_de_horario(OLD.client_id, (OLD.starts_at AT TIME ZONE 'America/Panama')::date) THEN
    NEW.paused_hold := false;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS sessions_reserva_de_horario ON sessions;
CREATE TRIGGER sessions_reserva_de_horario BEFORE INSERT OR UPDATE OF starts_at, client_id ON sessions
  FOR EACH ROW EXECUTE FUNCTION sesion_en_reserva_de_horario();
