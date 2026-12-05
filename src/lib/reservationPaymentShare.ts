import { supabase } from "@/integrations/supabase/client";
import { invokePmsFunction } from "@/lib/pmsApi";
import { generatePaymentLink } from "@/lib/stripePaymentLink";

const SITE_SETTINGS_ID = "00000000-0000-0000-0000-000000000001";

export type CheckinChargeIntent =
  | "checkin_reminder"
  | "payment_pending";

async function resolvePmsBaseUrl(): Promise<string> {
  const { data } = await supabase
    .from("site_settings")
    .select("pms_base_url")
    .eq("id", SITE_SETTINGS_ID)
    .maybeSingle();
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

export async function resolveReservationPaymentLink(input: {
  reservationId: string;
  establishmentId?: string;
  pendingAmount: number;
  stripeEnabled: boolean;
  description?: string;
  preferExistingCheckinLink?: boolean;
}): Promise<string> {
  if (input.preferExistingCheckinLink) {
    const existing = await getExistingCheckinChargePaymentLink(input.reservationId);
    if (existing) return existing;
  }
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