import { supabase } from "@/integrations/supabase/client";
import { invokePmsFunction } from "@/lib/pmsApi";
import { generatePaymentLink } from "@/lib/stripePaymentLink";
import { buildWebCheckinLocatorUrl } from "@/lib/webCheckinPublicUrl";

const SITE_SETTINGS_ID = "00000000-0000-0000-0000-000000000001";

export type CheckinChargeIntent =
  | "checkin_reminder"
  | "payment_pending";

function generateWebCheckinToken(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID().replace(/-/g, "");
  }
  return `${Date.now()}${Math.random().toString(16).slice(2)}`;
}

async function loadUrlSiteSettings() {
  const { data } = await supabase
    .from("site_settings")
    .select("pms_base_url, web_checkin_public_base_url")
    .eq("id", SITE_SETTINGS_ID)
    .maybeSingle();
  return data;
}

async function resolvePmsBaseUrl(): Promise<string> {
  const data = await loadUrlSiteSettings();
  const base = String(data?.pms_base_url || (typeof window !== "undefined" ? window.location.origin : "") || "")
    .replace(/\/$/, "");
  return base || "https://localhost";
}

export async function getExistingCheckinChargePaymentLink(reservationId: string): Promise<string | null> {
  const { data, error } = await supabase
    .from("checkin_charges")
    .select("payment_link_token, payment_link_expires_at")
    .eq("reservation_id", reservationId)
    .maybeSingle();
  if (error || !data?.payment_link_token) return null;
  const expiresAt = data.payment_link_expires_at ? new Date(String(data.payment_link_expires_at)) : null;
  if (expiresAt && expiresAt.getTime() < Date.now()) return null;
  const token = String(data.payment_link_token);
  const base = await resolvePmsBaseUrl();
  if (token.startsWith("pi_")) return `${base}/payment/${token}`;
  return `${base}/payment/checkin/${token}`;
}

/** Link de web check-in (mesma variável {{web_checkin_link}} do lembrete em Mensagens & Cobranças). */
export async function resolveReservationWebCheckinLink(
  reservationId: string,
  establishmentId?: string,
): Promise<string> {
  const { data: webRow } = await supabase
    .from("web_checkin")
    .select("locator")
    .eq("reservation_id", reservationId)
    .maybeSingle();

  let locator = String(webRow?.locator || "").trim();

  if (!locator) {
    const { data: charge } = await supabase
      .from("checkin_charges")
      .select("checkin_link_locator")
      .eq("reservation_id", reservationId)
      .maybeSingle();
    locator = String(charge?.checkin_link_locator || "").trim();
  }

  const { data: reservation, error: reservationError } = await supabase
    .from("reservations")
    .select("reservation_code, checkout_date, establishment_id")
    .eq("id", reservationId)
    .single();

  if (reservationError || !reservation) {
    throw new Error("Reserva não encontrada");
  }

  if (!locator) {
    const code = String(reservation.reservation_code || "").trim() || `WC-${reservationId.slice(0, 8)}`;
    locator = code;
    const estId = String(establishmentId || reservation.establishment_id || "").trim();
    if (estId) {
      const checkoutDate = reservation.checkout_date ? new Date(String(reservation.checkout_date)) : null;
      const expiresAt = new Date();
      expiresAt.setDate(expiresAt.getDate() + 30);
      if (checkoutDate && checkoutDate > expiresAt) expiresAt.setTime(checkoutDate.getTime());
      const { error: insertError } = await supabase.from("web_checkin").insert({
        reservation_id: reservationId,
        establishment_id: estId,
        token: generateWebCheckinToken(),
        locator: code,
        status: "pending",
        expires_at: expiresAt.toISOString(),
      });
      if (insertError && !/duplicate|unique|23505/i.test(insertError.message)) {
        console.warn("web_checkin insert:", insertError.message);
      }
    }
  }

  const settings = await loadUrlSiteSettings();
  const url = buildWebCheckinLocatorUrl(
    locator,
    settings,
    typeof window !== "undefined" ? window.location.origin : undefined,
  );
  if (!url) throw new Error("Não foi possível montar o link de web check-in.");
  return url;
}

export async function resolveReservationPaymentLink(input: {
  reservationId: string;
  establishmentId?: string;
  pendingAmount: number;
  stripeEnabled: boolean;
  description?: string;
}): Promise<string> {
  if (input.stripeEnabled) {
    if (input.pendingAmount <= 0) throw new Error("Não há valor pendente para gerar link de pagamento.");
    return generatePaymentLink(
      input.reservationId,
      input.pendingAmount,
      input.description || "Pagamento da reserva",
      input.establishmentId,
    );
  }
  const existing = await getExistingCheckinChargePaymentLink(input.reservationId);
  if (existing) return existing;
  throw new Error("Ative o Stripe no estabelecimento ou envie uma cobrança em Mensagens & Cobranças para gerar o link.");
}

export async function sendReservationCheckinCharge(input: {
  reservationId: string;
  intent: CheckinChargeIntent;
  phoneOverride?: string;
}): Promise<void> {
  const body: {
    reservation_ids: string[];
    intent: CheckinChargeIntent;
    phone_overrides?: Record<string, string>;
  } = {
    reservation_ids: [input.reservationId],
    intent: input.intent,
  };
  const phone = String(input.phoneOverride || "").trim();
  if (phone) body.phone_overrides = { [input.reservationId]: phone };

  const { data, error } = await invokePmsFunction("send-checkin-charge", { body });
  if (error) throw error;
  const results = (data as { results?: Array<{ success: boolean; error?: string }> })?.results ?? [];
  const row = results[0];
  if (!row?.success) {
    throw new Error(row?.error || "Não foi possível enviar a mensagem.");
  }
}

export async function isCheckinChargeActiveForEstablishment(establishmentId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from("checkin_charge_config")
    .select("enabled")
    .eq("establishment_id", establishmentId)
    .maybeSingle();
  if (error) return false;
  return data?.enabled === true;
}