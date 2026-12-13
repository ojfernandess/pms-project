import { addDays, format, isAfter, parseISO, startOfDay } from "date-fns";

export type PaymentTypeReceiptMeta = {
  payment_method?: string | null;
  payment_days?: number | null;
  show_installment_schedule_in_sales?: boolean | null;
};

export type PaymentReceiptRow = {
  payment_date?: string | null;
  payment_method?: string | null;
  installments?: number | null;
  notes?: string | null;
  payment_types?: PaymentTypeReceiptMeta | PaymentTypeReceiptMeta[] | null;
};

function paymentTypeMeta(payment: PaymentReceiptRow): PaymentTypeReceiptMeta | null {
  const pt = payment.payment_types;
  if (!pt) return null;
  return Array.isArray(pt) ? pt[0] ?? null : pt;
}

export function parseInstallmentDatesFromNotes(notes: string | null | undefined): string[] {
  const match = String(notes || "").match(/Datas das parcelas:\s*([^|]+)/i);
  if (!match?.[1]) return [];
  return match[1]
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Converte dd/MM/yyyy → yyyy-MM-dd */
export function parseBrDateToIso(br: string): string | null {
  const m = String(br).trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!m) return null;
  return `${m[3]}-${m[2]}-${m[1]}`;
}

function isoFromPaymentDate(paymentDate: string): string {
  const raw = String(paymentDate || "").slice(0, 10);
  return raw.length >= 10 ? raw : format(new Date(), "yyyy-MM-dd");
}

function installmentScheduleDates(payment: PaymentReceiptRow): string[] {
  const count = Math.max(1, Number(payment.installments) || 1);
  if (count <= 1) return [];

  const fromNotes = parseInstallmentDatesFromNotes(payment.notes)
    .map(parseBrDateToIso)
    .filter((d): d is string => Boolean(d));
  if (fromNotes.length >= count) return fromNotes.slice(0, count);

  const base = parseISO(isoFromPaymentDate(payment.payment_date || ""));
  const generated: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const d = new Date(base.getFullYear(), base.getMonth() + i, base.getDate());
    generated.push(format(d, "yyyy-MM-dd"));
  }
  return generated;
}

function receiptDateForBase(baseIso: string, paymentDays: number): string {
  const days = Math.max(0, Number(paymentDays) || 0);
  return format(addDays(parseISO(baseIso), days), "yyyy-MM-dd");
}

function isDirectCounterPaymentMethod(method: string): boolean {
  const m = String(method || "").toLowerCase();
  return m === "pix" || m === "credit_card" || m === "debit_card";
}

/** Previsão de recebimento para balcão (PIX/cartão) usando dias do tipo de pagamento. */
export function computeDirectCounterReceiptDates(payments: PaymentReceiptRow[]): string[] {
  const dates: string[] = [];
  for (const payment of payments) {
    const meta = paymentTypeMeta(payment);
    const method = String(meta?.payment_method || payment.payment_method || "");
    if (!isDirectCounterPaymentMethod(method)) continue;

    const paymentDays = Number(meta?.payment_days ?? 0) || 0;
    const installments = Math.max(1, Number(payment.installments) || 1);

    if (method === "credit_card" && installments > 1) {
      for (const inst of installmentScheduleDates(payment)) {
        dates.push(receiptDateForBase(inst, paymentDays));
      }
    } else {
      dates.push(receiptDateForBase(isoFromPaymentDate(payment.payment_date || ""), paymentDays));
    }
  }
  return [...dates].sort();
}

export function formatReceiptDatesLabel(dates: string[]): string {
  if (!dates.length) return "—";
  return dates
    .map((d) => {
      try {
        return format(parseISO(d), "dd/MM/yyyy");
      } catch {
        return d;
      }
    })
    .join(", ");
}

export function pickPrimaryExpectedReceiptDate(dates: string[]): string | null {
  if (!dates.length) return null;
  const today = startOfDay(new Date());
  const upcoming = dates.find((d) => {
    try {
      return !isAfter(today, startOfDay(parseISO(d)));
    } catch {
      return false;
    }
  });
  return upcoming ?? dates[dates.length - 1] ?? null;
}

export type InstallmentSalesDisplay = {
  installmentsCount: number;
  installmentsLabel: string;
  upcomingInstallmentsLabel: string;
};

/** Parcelas no faturamento (somente se o tipo permitir e for cartão crédito). */
export function buildInstallmentSalesDisplay(
  payments: PaymentReceiptRow[],
  referenceDate = new Date(),
): InstallmentSalesDisplay | null {
  let best: InstallmentSalesDisplay | null = null;

  for (const payment of payments) {
    const meta = paymentTypeMeta(payment);
    const method = String(meta?.payment_method || payment.payment_method || "");
    if (method !== "credit_card") continue;
    if (!meta?.show_installment_schedule_in_sales) continue;

    const count = Math.max(1, Number(payment.installments) || 1);
    if (count <= 1) continue;

    const schedule = installmentScheduleDates(payment);
    const today = startOfDay(referenceDate);
    const upcoming = schedule.filter((iso) => {
      try {
        return !isAfter(today, startOfDay(parseISO(iso)));
      } catch {
        return false;
      }
    });

    const upcomingLabel = formatReceiptDatesLabel(upcoming.length ? upcoming : schedule.slice(-1));
    const candidate: InstallmentSalesDisplay = {
      installmentsCount: count,
      installmentsLabel: `${count}x`,
      upcomingInstallmentsLabel: upcomingLabel,
    };

    if (!best || count > best.installmentsCount) best = candidate;
  }

  return best;
}