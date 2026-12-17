import type {
  EstablishmentBootstrapInventory,
  ReservationImportItem,
  ReservationImportMapping,
  ReservationImportPayload,
} from "./reservation-import.types";

export type BootstrapEntityKind = "building" | "category" | "room" | "pricing_plan";

export type BootstrapCatalogItem = {
  kind: BootstrapEntityKind;
  external_code: string;
  suggested_name: string;
  category_external_code?: string | null;
  building_external_code?: string | null;
  reservation_count: number;
};

export type BootstrapAutoCreateSelection = {
  buildings?: string[];
  categories?: string[];
  rooms?: string[];
  pricing_plans?: string[];
};

function normCode(value: string | null | undefined): string {
  return value != null ? String(value).trim() : "";
}

function mergeMappingFromReservation(
  inventory: EstablishmentBootstrapInventory,
  mapping: ReservationImportMapping | null | undefined,
) {
  if (!mapping) return;
  const cat = normCode(mapping.category_external_code);
  const room = normCode(mapping.room_external_code);
  const plan = normCode(mapping.pricing_plan_external_code);
  const building = normCode(mapping.building_external_code);

  if (building) {
    const list = inventory.buildings ?? (inventory.buildings = []);
    if (!list.some((b) => normCode(b.external_code) === building)) {
      list.push({ external_code: building, name: `Prédio ${building}` });
    }
  }
  if (cat) {
    const list = inventory.categories ?? (inventory.categories = []);
    if (!list.some((c) => normCode(c.external_code) === cat)) {
      list.push({
        external_code: cat,
        name: `Categoria ${cat}`,
        building_external_code: building || null,
      });
    }
  }
  if (room) {
    const list = inventory.rooms ?? (inventory.rooms = []);
    if (!list.some((r) => normCode(r.external_code) === room)) {
      list.push({
        external_code: room,
        room_number: room,
        name: `Quarto ${room}`,
        category_external_code: cat || "",
      });
    }
  }
  if (plan) {
    const list = inventory.pricing_plans ?? (inventory.pricing_plans = []);
    if (!list.some((p) => normCode(p.external_code) === plan)) {
      list.push({ external_code: plan, name: `Tarifário ${plan}` });
    }
  }
}

/** Monta inventário único a partir de `inventory` explícito + mappings das reservas. */
export function collectBootstrapInventory(payload: ReservationImportPayload): EstablishmentBootstrapInventory {
  const inventory: EstablishmentBootstrapInventory = {
    buildings: [...(payload.inventory?.buildings ?? [])],
    categories: [...(payload.inventory?.categories ?? [])],
    rooms: [...(payload.inventory?.rooms ?? [])],
    pricing_plans: [...(payload.inventory?.pricing_plans ?? [])],
  };

  for (const res of payload.reservations ?? []) {
    mergeMappingFromReservation(inventory, res.mapping);
  }

  return inventory;
}

function countMappingUsage(reservations: ReservationImportItem[]) {
  const counts = {
    building: new Map<string, number>(),
    category: new Map<string, number>(),
    room: new Map<string, number>(),
    plan: new Map<string, number>(),
  };
  for (const res of reservations) {
    const m = res.mapping || {};
    const bump = (map: Map<string, number>, code: string) => {
      if (!code) return;
      map.set(code, (map.get(code) ?? 0) + 1);
    };
    bump(counts.building, normCode(m.building_external_code));
    bump(counts.category, normCode(m.category_external_code));
    bump(counts.room, normCode(m.room_external_code));
    bump(counts.plan, normCode(m.pricing_plan_external_code));
  }
  return counts;
}

export function buildBootstrapCatalog(payload: ReservationImportPayload): BootstrapCatalogItem[] {
  const inventory = collectBootstrapInventory(payload);
  const usage = countMappingUsage(payload.reservations ?? []);
  const catalog: BootstrapCatalogItem[] = [];

  for (const b of inventory.buildings ?? []) {
    const code = normCode(b.external_code);
    if (!code) continue;
    catalog.push({
      kind: "building",
      external_code: code,
      suggested_name: (b.name || `Prédio ${code}`).trim(),
      reservation_count: usage.building.get(code) ?? 0,
    });
  }
  for (const c of inventory.categories ?? []) {
    const code = normCode(c.external_code);
    if (!code) continue;
    catalog.push({
      kind: "category",
      external_code: code,
      suggested_name: (c.name || `Categoria ${code}`).trim(),
      building_external_code: normCode(c.building_external_code) || null,
      reservation_count: usage.category.get(code) ?? 0,
    });
  }
  for (const r of inventory.rooms ?? []) {
    const code = normCode(r.external_code);
    if (!code) continue;
    catalog.push({
      kind: "room",
      external_code: code,
      suggested_name: (r.name || r.room_number || `Quarto ${code}`).trim(),
      category_external_code: normCode(r.category_external_code) || null,
      reservation_count: usage.room.get(code) ?? 0,
    });
  }
  for (const p of inventory.pricing_plans ?? []) {
    const code = normCode(p.external_code);
    if (!code) continue;
    catalog.push({
      kind: "pricing_plan",
      external_code: code,
      suggested_name: (p.name || `Tarifário ${code}`).trim(),
      reservation_count: usage.plan.get(code) ?? 0,
    });
  }

  const order: Record<BootstrapEntityKind, number> = {
    building: 0,
    category: 1,
    pricing_plan: 2,
    room: 3,
  };
  catalog.sort((a, b) => order[a.kind] - order[b.kind] || a.external_code.localeCompare(b.external_code));
  return catalog;
}

export function defaultAutoCreateFromCatalog(catalog: BootstrapCatalogItem[]): BootstrapAutoCreateSelection {
  const pick = (kind: BootstrapEntityKind) =>
    catalog.filter((c) => c.kind === kind).map((c) => c.external_code);
  return {
    buildings: pick("building"),
    categories: pick("category"),
    rooms: pick("room"),
    pricing_plans: pick("pricing_plan"),
  };
}