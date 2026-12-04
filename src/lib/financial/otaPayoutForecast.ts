import { addDays, format, parseISO } from "date-fns";
import {
  type HotelOtaFinancialSettings,
  type OtaFinancialPartner,
  normalizeOtaPartnerKey,
  resolveOtaPartnerPayoutRule,
  type OtaPartnerPayoutRule,
} from "@/lib/financial/otaFinancialConfig";

export type OtaReceiptForecastInput = {
  partner: OtaFinancialPartner | null;
  createdAtDate: string;
  checkinDate: string;
  checkoutDate: string;
  settings: HotelOtaFinancialSettings;
};

function toYmd(date: Date): string {
  return format(date, "yyyy-MM-dd");
}

function bookingMonthlyPayoutDate(checkoutDate: string, payoutDay: number): string {
  const co = parseISO(checkoutDate.slice(0, 10));
  const payoutMonth = new Date(co.getFullYear(), co.getMonth() + 1, 1);
  const lastDay = new Date(payoutMonth.getFullYear(), payoutMonth.getMonth() + 1, 0).getDate();
  const day = Math.min(Math.max(payoutDay, 1), 28, lastDay);
  return toYmd(new Date(payoutMonth.getFullYear(), payoutMonth.getMonth(), day));
}

export function computeOtaExpectedReceiptDate(
  input: OtaReceiptForecastInput,
  ruleOverride?: OtaPartnerPayoutRule,
): string | null {
  const partner = input.partner;
  if (!partner || partner === "Direct") return null;

  const rule = ruleOverride || resolveOtaPartnerPayoutRule(partner, input.settings);
  const ruleKey = String(rule.rule || "").trim();
  const checkin = input.checkinDate.slice(0, 10);
  const checkout = input.checkoutDate.slice(0, 10);

  if (partner === "Booking.com" || ruleKey === "booking_monthly") {
    return bookingMonthlyPayoutDate(checkout, input.settings.bookingComPayoutDay);
  }
  if (partner === "Airbnb" || ruleKey === "airbnb_day_after_checkin") {
    return toYmd(addDays(parseISO(checkin), 1));
  }
  if (partner === "Expedia" || ruleKey.startsWith("expedia_")) {
    switch (ruleKey) {
      case "expedia_evc_checkin":
        return checkin;
      case "expedia_evc_checkout":
        return checkout;
      case "expedia_bank_transfer": {
        const days = Number(rule.transferDays) > 0 ? Number(rule.transferDays) : 7;
        return toYmd(addDays(parseISO(checkout), days));
      }
      case "expedia_hotel_collect":
        return null;
      default:
        return toYmd(addDays(parseISO(checkout), 7));
    }
  }

  return null;
}

export function resolveReservationOtaPartner(
  otaSourceChannelName: string | null | undefined,
  otaChannelName: string | null | undefined,
  reservationChannel: string | null | undefined,
): OtaFinancialPartner | null {
  return (
    normalizeOtaPartnerKey(otaSourceChannelName) ||
    normalizeOtaPartnerKey(otaChannelName) ||
    normalizeOtaPartnerKey(reservationChannel)
  );
}