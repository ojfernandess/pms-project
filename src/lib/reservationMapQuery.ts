import { supabase } from "@/integrations/supabase/client";
import { RESERVATION_MAP_SELECT } from "@/lib/reservationRelationSelect";
import { recordReservationMapFetch } from "@/lib/reservationMapPerf";

export const RESERVATION_MAP_PAGE_SIZE = 2000;

function isMapRpcUnavailable(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const msg = String(error.message || "").toLowerCase();
  return (
    error.code === "PGRST202" ||
    error.code === "42883" ||
    msg.includes("list_reservations_for_map") ||
    msg.includes("could not find the function")
  );
}

export function normalizeMapRpcRows(data: unknown): any[] {
  if (Array.isArray(data)) return data;
  if (data == null) return [];
  if (typeof data === "string") {
    try {
      const parsed = JSON.parse(data) as unknown;
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

async function fetchMapReservationsPageViaRest(
  establishmentId: string,
  start: string,
  end: string,
  rangeFrom: number,
  signal?: AbortSignal,
): Promise<any[]> {
  let query = supabase
    .from("reservations")
    .select(RESERVATION_MAP_SELECT)
    .eq("establishment_id", establishmentId)
    .or(`and(checkout_date.gte.${start},checkin_date.lte.${end})`)
    .neq("status", "cancelled")
    .order("checkin_date", { ascending: true })
    .range(rangeFrom, rangeFrom + RESERVATION_MAP_PAGE_SIZE - 1);

  if (signal) {
    query = query.abortSignal(signal);
  }

  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

async function fetchMapReservationsPageViaRpc(
  establishmentId: string,
  start: string,
  end: string,
  offset: number,
  signal?: AbortSignal,
): Promise<{ rows: any[]; unavailable: boolean; mapCache?: "hit" | "miss" }> {
  let call = supabase.rpc("list_reservations_for_map", {
    p_establishment_id: establishmentId,
    p_range_start: start,
    p_range_end: end,
    p_limit: RESERVATION_MAP_PAGE_SIZE,
    p_offset: offset,
  });

  if (signal) {
    call = call.abortSignal(signal);
  }

  const { data, error, mapCache } = (await call) as {
    data: unknown;
    error: { message?: string; code?: string } | null;
    mapCache?: "hit" | "miss";
  };
  if (error) {
    if (isMapRpcUnavailable(error)) {
      return { rows: [], unavailable: true };
    }
    throw error;
  }

  return { rows: normalizeMapRpcRows(data), unavailable: false, mapCache };
}

/**
 * Reservas que intersectam [start, end] (datas YYYY-MM-DD), alinhado ao mapa:
 * checkout_date >= start AND checkin_date <= end, exceto canceladas.
 * Preferência: RPC `list_reservations_for_map`; fallback transparente para REST.
 */
export async function fetchMapReservationsForRange(
  establishmentId: string,
  start: string,
  end: string,
  signal?: AbortSignal,
): Promise<any[]> {
  const started = performance.now();
  const allRows: any[] = [];
  let offset = 0;
  let pageCount = 0;
  let useRestFallback = false;
  let mapCacheHits = 0;
  let mapCacheMisses = 0;

  while (true) {
    if (signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }

    let chunk: any[];

    if (useRestFallback) {
      chunk = await fetchMapReservationsPageViaRest(establishmentId, start, end, offset, signal);
    } else {
      const { rows, unavailable, mapCache } = await fetchMapReservationsPageViaRpc(
        establishmentId,
        start,
        end,
        offset,
        signal,
      );
      if (mapCache === "hit") mapCacheHits += 1;
      else if (mapCache === "miss") mapCacheMisses += 1;
      if (unavailable) {
        useRestFallback = true;
        offset = 0;
        allRows.length = 0;
        pageCount = 0;
        continue;
      }
      chunk = rows;
    }

    allRows.push(...chunk);
    pageCount += 1;

    if (chunk.length < RESERVATION_MAP_PAGE_SIZE) break;
    offset += RESERVATION_MAP_PAGE_SIZE;
  }

  const durationMs = Math.round(performance.now() - started);
  recordReservationMapFetch({
    establishmentId,
    start,
    end,
    rowCount: allRows.length,
    pageCount,
    durationMs,
    ...(mapCacheHits > 0 ? { mapCacheHits } : {}),
    ...(mapCacheMisses > 0 ? { mapCacheMisses } : {}),
  });

  return allRows;
}