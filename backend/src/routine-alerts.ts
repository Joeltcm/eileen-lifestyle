/**
 * Avisos a Eileen sobre rutinas que no avanzan. Aquí solo se decide QUÉ avisar; el envío vive en server.ts.
 * `reference_id` es la marca de «ya avisado»: la misma que se busca es la que se guarda.
 */
import { sql } from './db.js';

/** Clientes con plan de rutinas que llevan más días sin entrenar de lo que pide su plan. Se avisa una vez por cada última rutina. */
export async function clientesAtrasadosEnRutinas(hoy: string) {
  return sql`
    WITH activos AS (
      SELECT c.id AS client_id, c.full_name, c.owner_id, c.billing_cutoff_day,
             sp.routines_per_month
      FROM clients c
      JOIN service_plans sp ON sp.id = c.plan_id
      WHERE sp.service_type = 'rutinas'
        AND sp.routines_per_month IS NOT NULL AND sp.routines_per_month > 0
        AND c.status = 'active' AND c.service_mode = 'standard'
    ),
    periodo AS (
      SELECT a.*,
        CASE
          WHEN EXTRACT(DAY FROM (now() AT TIME ZONE 'America/Panama')) >= a.billing_cutoff_day
          THEN make_date(
            EXTRACT(YEAR FROM now() AT TIME ZONE 'America/Panama')::int,
            EXTRACT(MONTH FROM now() AT TIME ZONE 'America/Panama')::int,
            LEAST(a.billing_cutoff_day, (DATE_TRUNC('month', now() AT TIME ZONE 'America/Panama') + INTERVAL '1 month' - INTERVAL '1 day')::date - DATE_TRUNC('month', now() AT TIME ZONE 'America/Panama')::date + 1)::int
          )
          ELSE make_date(
            EXTRACT(YEAR FROM (now() AT TIME ZONE 'America/Panama') - INTERVAL '1 month')::int,
            EXTRACT(MONTH FROM (now() AT TIME ZONE 'America/Panama') - INTERVAL '1 month')::int,
            LEAST(a.billing_cutoff_day, (DATE_TRUNC('month', (now() AT TIME ZONE 'America/Panama') - INTERVAL '1 month') + INTERVAL '1 month' - INTERVAL '1 day')::date - DATE_TRUNC('month', (now() AT TIME ZONE 'America/Panama') - INTERVAL '1 month')::date + 1)::int
          )
        END AS periodo_inicio,
        CASE
          WHEN EXTRACT(DAY FROM (now() AT TIME ZONE 'America/Panama')) >= a.billing_cutoff_day
          THEN make_date(
            EXTRACT(YEAR FROM (now() AT TIME ZONE 'America/Panama') + INTERVAL '1 month')::int,
            EXTRACT(MONTH FROM (now() AT TIME ZONE 'America/Panama') + INTERVAL '1 month')::int,
            LEAST(a.billing_cutoff_day, (DATE_TRUNC('month', (now() AT TIME ZONE 'America/Panama') + INTERVAL '1 month') + INTERVAL '1 month' - INTERVAL '1 day')::date - DATE_TRUNC('month', (now() AT TIME ZONE 'America/Panama') + INTERVAL '1 month')::date + 1)::int
          )
          ELSE make_date(
            EXTRACT(YEAR FROM now() AT TIME ZONE 'America/Panama')::int,
            EXTRACT(MONTH FROM now() AT TIME ZONE 'America/Panama')::int,
            LEAST(a.billing_cutoff_day, (DATE_TRUNC('month', now() AT TIME ZONE 'America/Panama') + INTERVAL '1 month' - INTERVAL '1 day')::date - DATE_TRUNC('month', now() AT TIME ZONE 'America/Panama')::date + 1)::int
          )
        END AS periodo_fin
      FROM activos a
    ),
    conteo AS (
      SELECT p.*,
        COUNT(rc.id)::int AS hechas,
        MAX(rc.completed_on) AS ultima
      FROM periodo p
      LEFT JOIN routine_completions rc
        ON rc.client_id = p.client_id
        AND rc.completed_on >= p.periodo_inicio
        AND rc.completed_on < p.periodo_fin
      GROUP BY p.client_id, p.full_name, p.owner_id, p.billing_cutoff_day,
               p.routines_per_month, p.periodo_inicio, p.periodo_fin
    )
    , avisos AS (
      SELECT c.*, (${hoy}::date - COALESCE(c.ultima, c.periodo_inicio)) AS dias_desde,
        md5('routine-pace:' || c.client_id || ':' || COALESCE(c.ultima, c.periodo_inicio)::text)::uuid AS reference_id
      FROM conteo c WHERE c.hechas < c.routines_per_month
    )
    SELECT a.owner_id, a.full_name, a.hechas, a.routines_per_month, a.dias_desde, a.reference_id FROM avisos a
    WHERE a.dias_desde > CEIL((a.periodo_fin - a.periodo_inicio)::numeric / a.routines_per_month)
      AND NOT EXISTS (SELECT 1 FROM notification_deliveries nd WHERE nd.user_id = a.owner_id AND nd.kind = 'routine_pace' AND nd.reference_id = a.reference_id)`;
}

/** Rutinas enviadas para un viaje que nadie ha completado: de 3 a 7 días después del envío, una vez. Más viejas ya no sirven de aviso. */
export async function rutinasDeViajeSinCompletar(hoy: string) {
  return sql`
    SELECT * FROM (
      SELECT rd.id AS reference_id, rd.owner_id, rd.client_id, rd.client_name, rd.routine_title,
        (${hoy}::date - (rd.sent_at AT TIME ZONE 'America/Panama')::date) AS dias_desde
      FROM routine_deliveries rd JOIN clients c ON c.id = rd.client_id JOIN routines r ON r.id = rd.routine_id
      WHERE rd.kind = 'travel_link' AND c.status = 'active' AND c.service_mode <> 'test'
        AND NOT EXISTS (
          SELECT 1 FROM routine_completions rc JOIN routines hecha ON hecha.id = rc.routine_id
          WHERE rc.client_id = rd.client_id AND COALESCE(hecha.root_routine_id, hecha.id) = COALESCE(r.root_routine_id, r.id)
            AND (rc.completed_at IS NOT NULL OR rc.completion_percent >= 100) AND rc.completed_on >= (rd.sent_at AT TIME ZONE 'America/Panama')::date)
        AND NOT EXISTS (SELECT 1 FROM notification_deliveries nd WHERE nd.user_id = rd.owner_id AND nd.kind = 'travel_overdue' AND nd.reference_id = rd.id)
    ) envios
    WHERE dias_desde BETWEEN 3 AND 7`;
}
