const RING_KEY = "pms_reservation_map_perf_ring";
const RING_MAX = 40;

export type ReservationMapFetchRecord = {
  establishmentId: string;
  start: string;
  end: string;
  rowCount: number;
  pageCount: number;
  durationMs: number;
  mapCacheHits?: number;
  mapCacheMisses?: number;
  at: string;
};

function readRing(): ReservationMapFetchRecord[] {
  try {
    const raw = sessionStorage.getItem(RING_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ReservationMapFetchRecord[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeRing(ring: ReservationMapFetchRecord[]): void {
  try {
    sessionStorage.setItem(RING_KEY, JSON.stringify(ring.slice(-RING_MAX)));
  } catch {
    // ignore quota
  }
}

export function recordReservationMapFetch(
  meta: Omit<ReservationMapFetchRecord, "at">,
): void {
  const entry: ReservationMapFetchRecord = { ...meta, at: new Date().toISOString() };
  const ring = readRing();
  ring.push(entry);
  writeRing(ring);

  if (import.meta.env.DEV && typeof window !== "undefined") {
    (window as unknown as { __pmsReservationMapPerf?: ReservationMapFetchRecord[] }).__pmsReservationMapPerf =
      readRing();
  }
}

export function getReservationMapPerfRing(): ReservationMapFetchRecord[] {
  return readRing();
}