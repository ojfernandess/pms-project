-- RPC dedicada ao mapa de reservas: overlap de datas + embeds enxutos em uma ida ao banco.

CREATE OR REPLACE FUNCTION public.list_reservations_for_map(
  p_establishment_id UUID,
  p_range_start DATE,
  p_range_end DATE,
  p_limit INTEGER DEFAULT 2000,
  p_offset INTEGER DEFAULT 0
)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT COALESCE(
    jsonb_agg(row_data ORDER BY sort_checkin),
    '[]'::jsonb
  )
  FROM (
    SELECT
      r.checkin_date AS sort_checkin,
      jsonb_build_object(
        'id', r.id,
        'reservation_code', r.reservation_code,
        'establishment_id', r.establishment_id,
        'room_id', r.room_id,
        'category_id', r.category_id,
        'pricing_plan_id', r.pricing_plan_id,
        'checkin_date', r.checkin_date,
        'checkout_date', r.checkout_date,
        'checkin_time', r.checkin_time,
        'checkout_time', r.checkout_time,
        'adults', r.adults,
        'children', r.children,
        'status', r.status,
        'payment_status', r.payment_status,
        'total_amount', r.total_amount,
        'paid_amount', r.paid_amount,
        'guest_name', r.guest_name,
        'channel', r.channel,
        'notes', r.notes,
        'created_at', r.created_at,
        'expiration_date', r.expiration_date,
        'lodging_reservation_id', r.lodging_reservation_id,
        'room_categories', (
          SELECT to_jsonb(c)
          FROM (
            SELECT
              rc.id,
              rc.name,
              rc.slug,
              rc.type,
              rc.color,
              rc.day_use,
              rc.privacy,
              rc.bed_type,
              rc.size_sqm,
              rc.base_price,
              rc.created_at,
              rc.updated_at,
              rc.building_id,
              rc.abbreviation,
              rc.courtesy_age,
              rc.display_order,
              rc.courtesy_limit,
              rc.show_in_public,
              rc.capacity_adults,
              rc.capacity_children,
              rc.minimum_occupancy,
              rc.maximum_occupancy,
              rc.standard_occupancy,
              rc.accommodation_quantity,
              rc.highlight_badge,
              rc.establishment_id
            FROM public.room_categories rc
            WHERE rc.id = r.category_id
          ) c
        ),
        'pricing_plans', (
          SELECT to_jsonb(p)
          FROM (
            SELECT
              pp.id,
              pp.name,
              pp.external_pms_code,
              pp.color,
              pp.plan_type
            FROM public.pricing_plans pp
            WHERE pp.id = r.pricing_plan_id
          ) p
        ),
        'web_checkin', COALESCE(
          (
            SELECT jsonb_agg(
              jsonb_build_object(
                'status', w.status,
                'completed_at', w.completed_at
              )
              ORDER BY w.created_at NULLS LAST
            )
            FROM public.web_checkin w
            WHERE w.reservation_id = r.id
          ),
          '[]'::jsonb
        ),
        'reservation_service_fees', COALESCE(
          (
            SELECT jsonb_agg(
              jsonb_build_object(
                'amount', rsf.amount,
                'quantity', rsf.quantity
              )
            )
            FROM public.reservation_service_fees rsf
            WHERE rsf.reservation_id = r.id
          ),
          '[]'::jsonb
        )
      ) AS row_data
    FROM public.reservations r
    WHERE r.establishment_id = p_establishment_id
      AND r.status IS DISTINCT FROM 'cancelled'
      AND r.checkout_date >= p_range_start
      AND r.checkin_date <= p_range_end
    ORDER BY r.checkin_date ASC, r.id ASC
    LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 2000), 5000))
    OFFSET GREATEST(0, COALESCE(p_offset, 0))
  ) page;
$$;

COMMENT ON FUNCTION public.list_reservations_for_map(UUID, DATE, DATE, INTEGER, INTEGER) IS
  'Listagem paginada para o mapa de reservas (overlap de estadia + embeds leves).';

GRANT EXECUTE ON FUNCTION public.list_reservations_for_map(UUID, DATE, DATE, INTEGER, INTEGER)
  TO authenticated, service_role;