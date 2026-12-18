import { supabase } from "@/integrations/supabase/client";
import { RESERVATION_RELATIONS_LIST_SELECT } from "@/lib/reservationRelationSelect";

/** Páginas pequenas na primeira ida; o restante entra em fila (fetchNextPage). */
export const RESERVATION_LIST_PAGE_SIZE = 120;

export async function fetchReservationListPage(
  establishmentId: string | null,
  rangeFrom: number,
  signal?: AbortSignal,
): Promise<unknown[]> {
  let query = supabase
    .from("reservations")
    .select(RESERVATION_RELATIONS_LIST_SELECT)
    .is("lodging_reservation_id", null)
    .order("checkin_date", { ascending: false })
    .range(rangeFrom, rangeFrom + RESERVATION_LIST_PAGE_SIZE - 1);

  if (establishmentId) {
    query = query.eq("establishment_id", establishmentId);
  }

  if (signal) {
    query = query.abortSignal(signal);
  }

  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

/** Dispara cancelamento de pré-reservas expiradas sem bloquear a listagem. */
export function scheduleCancelExpiredPreregistrations(): void {
  void supabase
    .rpc("cancel_expired_preregistrations")
    .then(({ data: cancelledCount, error }) => {
      if (error) {
        console.error("Erro ao cancelar pré-reservas expiradas:", error);
        return;
      }
      if (cancelledCount && cancelledCount > 0) {
        console.log(`${cancelledCount} pré-reserva(s) expirada(s) cancelada(s) automaticamente`);
      }
    })
    .catch((err) => {
      console.error("Erro ao executar cancelamento de pré-reservas expiradas:", err);
    });
}