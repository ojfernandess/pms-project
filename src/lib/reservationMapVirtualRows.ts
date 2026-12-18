export const MAP_VIRTUAL_ROW_HEIGHT = {
  parkingHeader: 30,
  buildingHeader: 32,
  category: 40,
  room: 40,
} as const;

/** Só virtualiza com muitas linhas — abaixo disso o DOM completo evita complexidade. */
export const MAP_VIRTUALIZE_MIN_ROWS = 48;

export type MapVirtualRow =
  | { kind: "parking_header"; key: string; title: string; height: number }
  | { kind: "building_header"; key: string; buildingId: string; height: number }
  | { kind: "category"; key: string; categoryId: string; height: number }
  | { kind: "room"; key: string; categoryId: string; roomId: string; height: number };

type CategoryRow = {
  id: string;
  building_id?: string | null;
  category_kind?: string | null;
  buildings?: { id: string; name?: string | null } | null;
  rooms?: { id: string }[];
};

function splitLodgingAndParking<T extends CategoryRow>(cats: T[]) {
  return {
    lodging: cats.filter((c) => c.category_kind !== "parking"),
    parking: cats.filter((c) => c.category_kind === "parking"),
  };
}

function appendCategoryRows(
  rows: MapVirtualRow[],
  category: CategoryRow,
  expandedCategories: Set<string>,
) {
  rows.push({
    kind: "category",
    key: `cat-${category.id}`,
    categoryId: category.id,
    height: MAP_VIRTUAL_ROW_HEIGHT.category,
  });
  if (!expandedCategories.has(category.id)) return;
  for (const room of category.rooms || []) {
    if (!room?.id) continue;
    rows.push({
      kind: "room",
      key: `room-${room.id}`,
      categoryId: category.id,
      roomId: room.id,
      height: MAP_VIRTUAL_ROW_HEIGHT.room,
    });
  }
}

function appendParkingBlock(
  rows: MapVirtualRow[],
  title: string,
  key: string,
  parkingCategories: CategoryRow[],
  expandedCategories: Set<string>,
) {
  if (parkingCategories.length === 0) return;
  rows.push({
    kind: "parking_header",
    key,
    title,
    height: MAP_VIRTUAL_ROW_HEIGHT.parkingHeader,
  });
  for (const category of parkingCategories) {
    appendCategoryRows(rows, category, expandedCategories);
  }
}

/** Ordem igual à grade atual: sem prédio → prédios expandidos. */
export function buildReservationMapVirtualRows(
  categories: CategoryRow[],
  expandedCategories: Set<string>,
  expandedBuildings: Set<string>,
): MapVirtualRow[] {
  const rows: MapVirtualRow[] = [];
  const byBuilding = new Map<string | null, CategoryRow[]>();

  for (const category of categories) {
    const buildingId = category.building_id ?? null;
    if (!byBuilding.has(buildingId)) byBuilding.set(buildingId, []);
    byBuilding.get(buildingId)!.push(category);
  }

  const withoutBuilding = byBuilding.get(null) || [];
  const noBuildingSplit = splitLodgingAndParking(withoutBuilding);

  for (const category of noBuildingSplit.lodging) {
    appendCategoryRows(rows, category, expandedCategories);
  }

  const buildingEntries = [...byBuilding.entries()].filter(([buildingId]) => buildingId !== null);

  for (const [buildingId, buildingCategories] of buildingEntries) {
    rows.push({
      kind: "building_header",
      key: `building-${buildingId}`,
      buildingId,
      height: MAP_VIRTUAL_ROW_HEIGHT.buildingHeader,
    });
    if (!expandedBuildings.has(buildingId)) continue;

    const { lodging, parking } = splitLodgingAndParking(buildingCategories);
    for (const category of lodging) {
      appendCategoryRows(rows, category, expandedCategories);
    }
    const buildingName =
      buildingCategories.find((c) => c.buildings?.name)?.buildings?.name ||
      `Prédio ${buildingId.substring(0, 8)}`;
    appendParkingBlock(
      rows,
      `Estacionamento — ${buildingName}`,
      `parking-section-${buildingId}`,
      parking,
      expandedCategories,
    );
  }

  /** Estacionamento sem prédio: depois de todas as categorias de hospedagem (evita ficar acima dos prédios). */
  appendParkingBlock(
    rows,
    "Estacionamento — estabelecimento",
    "parking-section-est",
    noBuildingSplit.parking,
    expandedCategories,
  );

  return rows;
}