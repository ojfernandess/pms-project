/** Datas de reserva como dia civil (yyyy-MM-dd), sem deslocamento de fuso. */
export function normalizeReservationDay(value: string | null | undefined): Date | null {
  if (!value) return null;
  const d = new Date(String(value).slice(0, 10) + "T12:00:00");
  if (Number.isNaN(d.getTime())) return null;
  return d;
}

export function normalizeReservationStatus(status: string | null | undefined): string {
  const s = String(status ?? "").toLowerCase();
  if (s === "checked_in") return "checkedin";
  if (s === "checked_out") return "checkedout";
  if (s === "no_show") return "noshow";
  return s;
}

/** Alinhado ao mapa de reservas: check-in inclusivo, check-out exclusivo no dia da saída. */
export function reservationCoversOperationalNight(
  res: { checkin_date?: string | null; checkout_date?: string | null },
  dateStr: string,
): boolean {
  const checkin = normalizeReservationDay(res.checkin_date);
  const checkout = normalizeReservationDay(res.checkout_date);
  const day = normalizeReservationDay(dateStr);
  if (!checkin || !checkout || !day) return false;
  return checkin.getTime() <= day.getTime() && checkout.getTime() > day.getTime();
}

/** Reserva conta para taxa de ocupação na noite operacional do dia. */
export function reservationOccupiesOperationalNight(
  res: { checkin_date?: string | null; checkout_date?: string | null; status?: string | null },
  dateStr: string,
): boolean {
  const status = normalizeReservationStatus(res.status);
  if (status === "cancelled" || status === "checkedout") return false;
  if (
    status === "noshow" &&
    normalizeReservationDay(res.checkin_date)?.getTime() === normalizeReservationDay(dateStr)?.getTime()
  ) {
    return false;
  }
  return reservationCoversOperationalNight(res, dateStr);
}