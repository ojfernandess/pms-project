import { addYears, parseISO, startOfDay } from "date-fns";

const STORAGE_PREFIX = "pms.reservationMap.viewport.";

export type ReservationMapViewport = {
  startDate: Date;
  viewDays: number;
};

function storageKey(establishmentId: string): string {
  return `${STORAGE_PREFIX}${establishmentId}`;
}

export function readReservationMapViewport(establishmentId: string | null | undefined): ReservationMapViewport | null {
  if (!establishmentId || typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(storageKey(establishmentId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { start?: string; viewDays?: number };
    if (!parsed.start || !/^\d{4}-\d{2}-\d{2}$/.test(parsed.start)) return null;
    const startDate = startOfDay(parseISO(parsed.start));
    if (Number.isNaN(startDate.getTime())) return null;
    const viewDays =
      typeof parsed.viewDays === "number" && parsed.viewDays >= 7 && parsed.viewDays <= 90
        ? parsed.viewDays
        : 30;
    return { startDate, viewDays };
  } catch {
    return null;
  }
}

export function writeReservationMapViewport(
  establishmentId: string | null | undefined,
  viewport: { startDate: Date; viewDays: number },
): void {
  if (!establishmentId || typeof window === "undefined") return;
  try {
    const start = viewport.startDate.toISOString().slice(0, 10);
    sessionStorage.setItem(
      storageKey(establishmentId),
      JSON.stringify({ start, viewDays: viewport.viewDays }),
    );
  } catch {
    /* quota / private mode */
  }
}

/** Limites do seletor rápido de ano no calendário do mapa. */
export function reservationMapCalendarYearBounds(reference = new Date()): { fromYear: number; toYear: number } {
  const y = reference.getFullYear();
  return { fromYear: y - 12, toYear: addYears(reference, 3).getFullYear() };
}