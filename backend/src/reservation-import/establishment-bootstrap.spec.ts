import { buildBootstrapCatalog, collectBootstrapInventory } from "./establishment-bootstrap";
import type { ReservationImportPayload } from "./reservation-import.types";

describe("establishment-bootstrap", () => {
  it("agrega códigos do mapping das reservas", () => {
    const payload: ReservationImportPayload = {
      reservations: [
        {
          mapping: {
            category_external_code: "182",
            room_external_code: "34",
            pricing_plan_external_code: "031992",
          },
        },
      ],
    };
    const inventory = collectBootstrapInventory(payload);
    expect(inventory.categories?.[0]?.external_code).toBe("182");
    expect(inventory.rooms?.[0]?.external_code).toBe("34");
    expect(inventory.pricing_plans?.[0]?.external_code).toBe("031992");
    const catalog = buildBootstrapCatalog(payload);
    expect(catalog.some((c) => c.kind === "category" && c.external_code === "182")).toBe(true);
  });
});