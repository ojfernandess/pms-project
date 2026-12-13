import { describe, expect, it } from "vitest";
import { computeOccupancyOperationalSummary } from "@/lib/occupancyOperationalSummary";
import type { RoomOccupancyData } from "@/hooks/useOccupancyMap";

function room(partial: Partial<RoomOccupancyData>): RoomOccupancyData {
  return {
    id: partial.id ?? "1",
    room_number: "101",
    category_id: "c1",
    category_name: "Std",
    status: partial.status ?? "available",
    ...partial,
  };
}

describe("computeOccupancyOperationalSummary", () => {
  it("conta quarto com occupies_operational_night mesmo quando status visual é available", () => {
    const summary = computeOccupancyOperationalSummary([
      room({ status: "available", occupies_operational_night: true }),
      room({ id: "2", status: "available" }),
    ]);
    expect(summary.taxa_ocupacao_real).toBe(50);
  });

  it("ignora manutenção e bloqueio no numerador da taxa", () => {
    const summary = computeOccupancyOperationalSummary([
      room({ status: "maintenance", occupies_operational_night: true }),
      room({ id: "2", status: "blocked", occupies_operational_night: true }),
      room({ id: "3", status: "occupied" }),
    ]);
    expect(summary.taxa_ocupacao_real).toBe(33);
  });
});