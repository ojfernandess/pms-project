export type ReservationImportPerson = {
  full_name?: string;
  email?: string | null;
  phone?: string | null;
  document_type?: string | null;
  document_number?: string | null;
  birth_date?: string | null;
  nationality?: string | null;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  postal_code?: string | null;
  country?: string | null;
  notes?: string | null;
};

export type ReservationImportMapping = {
  building_external_code?: string | null;
  category_external_code?: string | null;
  room_external_code?: string | null;
  pricing_plan_external_code?: string | null;
};

export type ReservationImportCheckinGuest = {
  name?: string;
  document_number?: string | null;
  document_type?: string | null;
  email?: string | null;
  phone?: string | null;
  birth_date?: string | null;
  is_main_guest?: boolean;
  nationality?: string | null;
  city?: string | null;
  state?: string | null;
  country?: string | null;
  postal_code?: string | null;
  street?: string | null;
  number?: string | null;
  neighborhood?: string | null;
};

export type ReservationImportPayment = {
  amount?: number | string;
  payment_method?: string;
  payment_date?: string | null;
  notes?: string | null;
};

export type ReservationImportItem = {
  external_id?: string | null;
  reservation_code?: string | null;
  identification_number?: string | number | null;
  status?: string | null;
  payment_status?: string | null;
  channel?: string | null;
  /** Data/hora de criação da reserva no PMS de origem (ISO 8601, ex. 2026-11-18T10:30:00.000Z) */
  created_at?: string | null;
  checkin_date?: string | null;
  checkout_date?: string | null;
  checkin_time?: string | null;
  checkout_time?: string | null;
  adults?: number | null;
  children?: number | null;
  total_amount?: number | string | null;
  paid_amount?: number | string | null;
  notes?: string | null;
  mapping?: ReservationImportMapping | null;
  financial_responsible?: ReservationImportPerson | null;
  guest?: ReservationImportPerson | null;
  checkin?: {
    completed?: boolean;
    locator?: string | null;
    guests?: ReservationImportCheckinGuest[];
  } | null;
  payments?: ReservationImportPayment[] | null;
};

export type EstablishmentBootstrapInventory = {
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
    category_external_code: string;
  }>;
  pricing_plans?: Array<{
    external_code: string;
    name?: string | null;
    category_external_codes?: string[] | null;
  }>;
};

/** Documentação opcional no JSON (ignorada na importação). */
export type ReservationImportFieldHints = Record<string, string>;

/** upsert: atualiza se achar duplicata; replace: exclui e recria; skip: ignora; reject: erro na linha */
export type ReservationImportDuplicateStrategy = "upsert" | "replace" | "skip" | "reject";

export type ReservationImportOptions = {
  duplicate_strategy?: ReservationImportDuplicateStrategy;
};

export type ReservationImportPayload = {
  version?: string;
  exported_at?: string;
  establishment?: { id?: string; external_code?: string };
  /** Guia dos campos do modelo; não altera o processamento da importação. */
  field_hints?: ReservationImportFieldHints;
  /** Opções de importação (persistidas no job). */
  import_options?: ReservationImportOptions;
  inventory?: EstablishmentBootstrapInventory;
  reservations?: ReservationImportItem[];
};

export type BootstrapAutoCreateSelection = {
  buildings?: string[];
  categories?: string[];
  rooms?: string[];
  pricing_plans?: string[];
};

export type ReservationImportError = {
  code: string;
  reservation_code?: string | null;
  guest_name?: string | null;
  mapping_field?: string | null;
  external_code?: string | null;
  message: string;
  index?: number;
};
