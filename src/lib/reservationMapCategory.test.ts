import { describe, expect, it } from "vitest";
import { isParkingMapCategory, splitMapLodgingAndParking } from "@/lib/reservationMapCategory";

describe("reservationMapCategory", () => {
  it("detects parking by name when category_kind is missing", () => {
    expect(isParkingMapCategory({ name: "Estacionamento Coberto" })).toBe(true);
    expect(isParkingMapCategory({ name: "Deluxe" })).toBe(false);
  });

  it("orders lodging before parking", () => {
    const { lodging, parking } = splitMapLodgingAndParking([
      { id: "1", name: "Estacionamento", category_kind: "parking" },
      { id: "2", name: "Executiva" },
      { id: "3", name: "Deluxe" },
    ]);
    expect(lodging.map((c) => c.id)).toEqual(["3", "2"]);
    expect(parking.map((c) => c.id)).toEqual(["1"]);
  });
});