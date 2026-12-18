import { describe, expect, it } from "vitest";
import {
  normalizeMapRpcRows,
  RESERVATION_MAP_PAGE_SIZE,
} from "@/lib/reservationMapQuery";

describe("reservationMapQuery", () => {
  it("uses a page size large enough for dense periods without silent truncation", () => {
    expect(RESERVATION_MAP_PAGE_SIZE).toBeGreaterThanOrEqual(1000);
  });

  it("normalizes RPC jsonb payload to row array", () => {
    expect(normalizeMapRpcRows([{ id: "1" }])).toEqual([{ id: "1" }]);
    expect(normalizeMapRpcRows('[{"id":"2"}]')).toEqual([{ id: "2" }]);
    expect(normalizeMapRpcRows(null)).toEqual([]);
  });
});