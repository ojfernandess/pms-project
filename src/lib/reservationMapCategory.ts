import { PARKING_CATEGORY_KIND } from "@/lib/parkingFeeConfig";

export type MapCategoryFields = {
  category_kind?: string | null;
  name?: string | null;
  type?: string | null;
  slug?: string | null;
};

/** Igual ao mapa de ocupação + type/slug — evita estacionamento tratado como hospedagem sem category_kind no SELECT. */
export function isParkingMapCategory(category: MapCategoryFields | null | undefined): boolean {
  if (!category) return false;
  if (category.category_kind === PARKING_CATEGORY_KIND) return true;
  const type = String(category.type ?? "").trim().toLowerCase();
  if (type === "parking" || type === "estacionamento") return true;
  const name = String(category.name ?? "").trim().toLowerCase();
  if (/estacionamento|vaga(s)?|garagem|parking|car park/.test(name)) return true;
  const slug = String(category.slug ?? "").trim().toLowerCase();
  if (/estacionamento|parking|vaga|garagem/.test(slug)) return true;
  return false;
}

export function splitMapLodgingAndParking<T extends MapCategoryFields>(categories: T[]): {
  lodging: T[];
  parking: T[];
} {
  const lodging: T[] = [];
  const parking: T[] = [];
  for (const category of categories) {
    if (isParkingMapCategory(category)) parking.push(category);
    else lodging.push(category);
  }
  const byName = (a: T, b: T) => String(a.name ?? "").localeCompare(String(b.name ?? ""), undefined, {
    numeric: true,
  });
  lodging.sort(byName);
  parking.sort(byName);
  return { lodging, parking };
}

/** Cabeçalho de categoria — estacionamento no mesmo tom das seções 🅿️ (diferente do hospedagem). */
export const MAP_PARKING_CATEGORY_HEADER_ROW_CLASS =
  "border-slate-300/90 bg-slate-600/12 hover:bg-slate-600/18";
export const MAP_PARKING_CATEGORY_HEADER_LABEL_CLASS =
  "border-slate-500 bg-slate-600/95 text-slate-50";
export const MAP_PARKING_CATEGORY_HEADER_GRID_CELL_CLASS = "border-slate-500/40 bg-slate-600/20";

export const MAP_PARKING_ROOM_ROW_CLASS = "bg-slate-100/95 hover:bg-slate-200/55 border-slate-200/90";
export const MAP_PARKING_ROOM_LABEL_CLASS = "bg-slate-100/95 border-slate-200/90 text-slate-700";