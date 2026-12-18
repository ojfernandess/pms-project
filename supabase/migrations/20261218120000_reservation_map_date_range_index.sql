-- Mapa de reservas: filtro por establishment + overlap de estadia (checkin/checkout), sem canceladas.
-- Complementa idx_reservations_establishment_id e idx_reservations_checkin_date isolados.

CREATE INDEX IF NOT EXISTS idx_reservations_establishment_map_date_range
  ON public.reservations (establishment_id, checkin_date, checkout_date)
  WHERE status IS DISTINCT FROM 'cancelled';

COMMENT ON INDEX idx_reservations_establishment_map_date_range IS
  'Acelera listagem do mapa: establishment_id + intervalo [checkin_date, checkout_date], exclui canceladas';