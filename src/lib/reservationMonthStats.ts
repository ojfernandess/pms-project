import { endOfMonth, format, startOfMonth } from "date-fns";
import { dateInRange, enumerateStayNights } from "@/lib/financial/operatingReportEngine";

export type ReservationMonthStats = {
  confirmed: number;
  pending: number;
  unpaid: number;
  checkinsToday: number;
};

/** Mesma lógica dos cards em Reservas (mês civil atual + check-in hoje). */
export function computeReservationMonthStats(
  reservations: Array<{
    checkin_date?: string | null;
    checkout_date?: string | null;
    status?: string | null;
    paid_amount?: number | null;
    total_amount?: number | null;
    reservation_service_fees?: Array<{ amount?: number | null; quantity?: number | null }> | null;
  }>,
  referenceDate: Date = new Date(),
): ReservationMonthStats {
  const monthStart = format(startOfMonth(referenceDate), "yyyy-MM-dd");
  const monthEnd = format(endOfMonth(referenceDate), "yyyy-MM-dd");
  const today = format(referenceDate, "yyyy-MM-dd");

  const hasStayNightInCurrentMonth = (r: { checkin_date?: string | null; checkout_date?: string | null }) => {
    if (!r.checkin_date || !r.checkout_date) return false;
    const nights = enumerateStayNights(r.checkin_date, r.checkout_date);
    return nights.some((night) => dateInRange(night, monthStart, monthEnd));
  };

  let confirmed = 0;
  let pending = 0;
  let unpaid = 0;
  let checkinsToday = 0;

  for (const r of reservations) {
    if (!hasStayNightInCurrentMonth(r)) continue;

    if (
      ["blocked", "cancelled", "checkedin", "checkedout", "noshow", "preregistration"].includes(
        String(r.status || ""),
      )
    ) {
      continue;
    }

    const paidAmount = Number(r.paid_amount || 0);
    const baseTotalAmount = Number(r.total_amount || 0);
    const serviceFeesTotal = (r.reservation_service_fees || []).reduce((sum, fee) => {
      return sum + Number(fee.amount || 0) * Number(fee.quantity || 1);
    }, 0);
    const totalWithFees = baseTotalAmount + serviceFeesTotal;

    let isConfirmed = false;
    let isPending = false;
    let isUnpaid = false;

    if (paidAmount === 0) {
      isUnpaid = true;
    } else if (paidAmount >= baseTotalAmount && baseTotalAmount > 0) {
      isConfirmed = true;
      if (serviceFeesTotal > 0 && paidAmount < totalWithFees) {
        isPending = true;
      }
    } else {
      isPending = true;
    }

    if (isConfirmed) confirmed++;
    if (isPending) pending++;
    if (isUnpaid) unpaid++;

    if (r.checkin_date === today && (isConfirmed || isPending || isUnpaid)) {
      checkinsToday++;
    }
  }

  return { confirmed, pending, unpaid, checkinsToday };
}