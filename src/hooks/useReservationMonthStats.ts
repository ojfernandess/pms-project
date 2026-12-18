import { useQuery } from "@tanstack/react-query";
import { format, startOfMonth } from "date-fns";
import { endOfMonth } from "date-fns";
import { useEstablishment } from "@/contexts/EstablishmentContext";
import { getSelectedEstablishmentId } from "@/lib/establishmentUtils";
import { fetchMapReservationsForRange } from "@/lib/reservationMapQuery";
import { computeReservationMonthStats } from "@/lib/reservationMonthStats";

/** Cards do topo em Reservas — independente da aba (lista/mapa). */
export function useReservationMonthStats() {
  const { selectedEstablishment } = useEstablishment();
  const establishmentId = selectedEstablishment?.id ?? getSelectedEstablishmentId();
  const monthKey = format(startOfMonth(new Date()), "yyyy-MM");

  const query = useQuery({
    queryKey: ["reservations", establishmentId, "month-stats", monthKey],
    enabled: !!establishmentId,
    staleTime: 60_000,
    refetchInterval: 60_000,
    queryFn: async ({ signal }) => {
      const start = format(startOfMonth(new Date()), "yyyy-MM-dd");
      const end = format(endOfMonth(new Date()), "yyyy-MM-dd");
      return fetchMapReservationsForRange(establishmentId!, start, end, signal);
    },
  });

  const stats = computeReservationMonthStats(query.data ?? []);

  return {
    stats,
    isLoading: query.isPending && !query.data,
    isFetching: query.isFetching,
    refetch: query.refetch,
  };
}