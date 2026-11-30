-- Reanudar una pausa solo descongelaba las clases de esa hora en adelante: una clase de la misma mañana se quedaba
-- "Reservado (En Pausa)" aunque el cliente ya estuviera activo (Iraida, 29-11-2026). Desde ahora se descongela desde el DÍA
-- de la reanudación (en Panamá). Esto repara las que ya quedaron así: clases congeladas de clientes SIN pausa abierta, cuyo día
-- es el de su última reanudación o posterior. Las de días anteriores sí cayeron dentro de la pausa y siguen congeladas.
UPDATE sessions s
SET paused_hold = false, updated_at = now()
FROM (
  SELECT DISTINCT ON (client_id) client_id, (resumed_at AT TIME ZONE 'America/Panama')::date AS dia
  FROM client_package_pauses
  WHERE status = 'resumed' AND resumed_at IS NOT NULL
  ORDER BY client_id, resumed_at DESC
) r
WHERE s.client_id = r.client_id
  AND s.paused_hold = true
  AND (s.starts_at AT TIME ZONE 'America/Panama')::date >= r.dia
  AND NOT EXISTS (SELECT 1 FROM client_package_pauses pp WHERE pp.client_id = s.client_id AND pp.status = 'active');
