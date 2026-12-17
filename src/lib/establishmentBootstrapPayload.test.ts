import { describe, expect, it } from "vitest";
import { mergeBootstrapDisplayNamesIntoPayload } from "@/lib/establishmentBootstrapPayload";
import type { BootstrapCatalogRow } from "@/lib/reservationImportApi";

describe("mergeBootstrapDisplayNamesIntoPayload", () => {
  it("grava nomes editados de categoria e tarifário no inventory", () => {
    const payload = { reservations: [{ mapping: { category_external_code: "182" } }] };
    const catalog: BootstrapCatalogRow[] = [
      {
        kind: "category",
        external_code: "182",
        suggested_name: "Categoria 182",
        reservation_count: 1,
      },
      {
        kind: "pricing_plan",
        external_code: "031992",
        suggested_name: "Tarifário 031992",
        reservation_count: 1,
      },
    ];
    const merged = mergeBootstrapDisplayNamesIntoPayload(
      payload,
      {
        "category:182": "Suíte Master",
        "pricing_plan:031992": "BAR Corporativo",
      },
      catalog,
    ) as { inventory?: { categories?: { name?: string }[]; pricing_plans?: { name?: string }[] } };

    expect(merged.inventory?.categories?.[0]?.name).toBe("Suíte Master");
    expect(merged.inventory?.pricing_plans?.[0]?.name).toBe("BAR Corporativo");
  });
});