import type { BootstrapCatalogRow } from "@/lib/reservationImportApi";

export type BootstrapRowKey = `${BootstrapCatalogRow["kind"]}:${string}`;

export function bootstrapRowKey(kind: BootstrapCatalogRow["kind"], externalCode: string): BootstrapRowKey {
  return `${kind}:${externalCode}`;
}

type InventoryShape = {
  buildings?: Array<{ external_code: string; name?: string | null }>;
  categories?: Array<{
    external_code: string;
    name?: string | null;
    building_external_code?: string | null;
    base_price?: number | string | null;
    capacity_adults?: number | null;
  }>;
  rooms?: Array<{
    external_code: string;
    room_number?: string | null;
    name?: string | null;
    category_external_code?: string;
  }>;
  pricing_plans?: Array<{ external_code: string; name?: string | null }>;
};

/** Aplica nomes editados na UI ao bloco `inventory` do payload enviado ao backend. */
export function mergeBootstrapDisplayNamesIntoPayload(
  payload: Record<string, unknown>,
  displayNames: Record<string, string>,
  catalog: BootstrapCatalogRow[],
): Record<string, unknown> {
  const next = structuredClone(payload) as { inventory?: InventoryShape; reservations?: unknown[] };
  if (!next.inventory) next.inventory = {};
  const inv = next.inventory;

  const nameFor = (row: BootstrapCatalogRow) => {
    const key = bootstrapRowKey(row.kind, row.external_code);
    const custom = displayNames[key]?.trim();
    return custom || row.suggested_name;
  };

  for (const row of catalog) {
    const name = nameFor(row);
    if (row.kind === "building") {
      inv.buildings = inv.buildings ?? [];
      upsertByCode(inv.buildings, row.external_code, { external_code: row.external_code, name });
    } else if (row.kind === "category") {
      inv.categories = inv.categories ?? [];
      upsertByCode(inv.categories, row.external_code, {
        external_code: row.external_code,
        name,
        building_external_code: row.building_external_code ?? undefined,
      });
    } else if (row.kind === "room") {
      inv.rooms = inv.rooms ?? [];
      upsertByCode(inv.rooms, row.external_code, {
        external_code: row.external_code,
        name,
        room_number: row.suggested_name,
        category_external_code: row.category_external_code || "",
      });
    } else if (row.kind === "pricing_plan") {
      inv.pricing_plans = inv.pricing_plans ?? [];
      upsertByCode(inv.pricing_plans, row.external_code, { external_code: row.external_code, name });
    }
  }

  return next as Record<string, unknown>;
}

function upsertByCode<T extends { external_code: string }>(list: T[], code: string, item: T) {
  const idx = list.findIndex((x) => String(x.external_code) === String(code));
  if (idx >= 0) list[idx] = { ...list[idx], ...item };
  else list.push(item);
}

export function localBootstrapAnalyzeStats(payload: Record<string, unknown>) {
  const reservations = Array.isArray(payload.reservations) ? payload.reservations : [];
  const inv = (payload.inventory ?? {}) as InventoryShape;
  const mappingSets = {
    categories: new Set<string>(),
    rooms: new Set<string>(),
    plans: new Set<string>(),
    buildings: new Set<string>(),
  };
  for (const res of reservations) {
    const m = (res as { mapping?: Record<string, string> }).mapping;
    if (!m) continue;
    if (m.category_external_code) mappingSets.categories.add(String(m.category_external_code));
    if (m.room_external_code) mappingSets.rooms.add(String(m.room_external_code));
    if (m.pricing_plan_external_code) mappingSets.plans.add(String(m.pricing_plan_external_code));
    if (m.building_external_code) mappingSets.buildings.add(String(m.building_external_code));
  }
  return {
    reservation_count: reservations.length,
    inventory_counts: {
      buildings: inv.buildings?.length ?? 0,
      categories: inv.categories?.length ?? 0,
      rooms: inv.rooms?.length ?? 0,
      pricing_plans: inv.pricing_plans?.length ?? 0,
    },
    mapping_counts: {
      buildings: mappingSets.buildings.size,
      categories: mappingSets.categories.size,
      rooms: mappingSets.rooms.size,
      pricing_plans: mappingSets.plans.size,
    },
  };
}

export const BOOTSTRAP_ANALYZE_STEP_COUNT = 5;