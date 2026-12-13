import type { OccupancyOperationalSummary, RoomOccupancyData } from "@/hooks/useOccupancyMap";

const VISUAL_OCCUPIED_STATUSES = new Set(["occupied", "last_day", "reserved"]);

function roomCountsForOccupancyRate(room: RoomOccupancyData): boolean {
  if (room.status === "maintenance" || room.status === "blocked") return false;
  if (VISUAL_OCCUPIED_STATUSES.has(room.status)) return true;
  return room.occupies_operational_night === true;
}

export function emptyOccupancyOperationalSummary(): OccupancyOperationalSummary {
  return {
    total_rooms: 0,
    saídas_hoje: 0,
    entradas_hoje: 0,
    stayovers: 0,
    disponíveis: 0,
    sujo: 0,
    manutenção: 0,
    bloqueados: 0,
    taxa_ocupacao_real: 0,
  };
}

/** Resumo operacional do dia (taxa de ocupação e contadores). */
export function computeOccupancyOperationalSummary(
  processedRooms: RoomOccupancyData[],
): OccupancyOperationalSummary {
  const total = processedRooms.length;
  const occupiedForRate = processedRooms.filter(roomCountsForOccupancyRate).length;

  return {
    total_rooms: total,
    saídas_hoje: processedRooms.filter(
      (r) => r.reservation_operational_type === "checkout_today" || r.status === "last_day",
    ).length,
    entradas_hoje: processedRooms.filter(
      (r) =>
        r.reservation_operational_type === "checkin_today" || r.reservation_operational_type === "day_use",
    ).length,
    stayovers: processedRooms.filter((r) => r.reservation_operational_type === "stayover").length,
    disponíveis: processedRooms.filter((r) => r.status === "available").length,
    sujo: processedRooms.filter((r) => r.status === "dirty" || r.status === "dirty_priority").length,
    manutenção: processedRooms.filter((r) => r.status === "maintenance").length,
    bloqueados: processedRooms.filter((r) => r.status === "blocked").length,
    taxa_ocupacao_real: total > 0 ? Math.round((occupiedForRate / total) * 100) : 0,
  };
}