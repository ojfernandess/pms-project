import {
  paymentCarrierFeeAmount,
  type PaymentTypeFeeFields,
} from "@/lib/financial/operatingReportEngine";

export type PmsPaymentCarrierSlice = {
  code?: string | null;
  description?: string | null;
};

export type PmsPaymentFeeInput = {
  id?: string;
  reservation_id?: string | null;
  notes?: string | null;
  payment_method?: string | null;
  installments?: number | null;
  amount?: number | null;
  payment_types?: PaymentTypeFeeFields | PaymentTypeFeeFields[] | null;
  payment_carriers?: PmsPaymentCarrierSlice | PmsPaymentCarrierSlice[] | null;
};

export function paymentCarrierRow(payment: PmsPaymentFeeInput): PmsPaymentCarrierSlice | null {
  const carrier = payment.payment_carriers;
  if (!carrier) return null;
  return Array.isArray(carrier) ? carrier[0] ?? null : carrier;
}

export function paymentTypeRow(payment: PmsPaymentFeeInput): PaymentTypeFeeFields | null {
  const pt = payment.payment_types;
  if (!pt) return null;
  return Array.isArray(pt) ? pt[0] ?? null : pt;
}

/** Pagamento registrado pelo webhook Stripe (`registerStripePaymentInPms`). */
export function isStripePaymentCarrierLabel(label: string | null | undefined): boolean {
  return String(label || "").toUpperCase().includes("STRIPE");
}

export function isStripePmsPayment(payment: PmsPaymentFeeInput): boolean {
  const notes = String(payment.notes || "");
  if (notes.includes("[STRIPE]")) return true;
  const code = String(paymentCarrierRow(payment)?.code || "").toUpperCase();
  return code === "STRIPE";
}

const INTENT_IN_NOTES = /Payment Intent:\s*(pi_[a-zA-Z0-9]+)/i;

export function extractStripePaymentIntentId(notes: string | null | undefined): string | null {
  const text = String(notes || "");
  const match = text.match(INTENT_IN_NOTES);
  return match?.[1] ?? null;
}

export function stripeBalanceFeeToCurrency(feeCents: number | string | bigint | null | undefined): number {
  const cents = Number(feeCents ?? 0);
  if (!Number.isFinite(cents) || cents <= 0) return 0;
  return cents / 100;
}

/**
 * Taxa a deduzir do líquido: Stripe usa `stripe_balance_transactions.fee`;
 * demais portadores usam % configurada em `payment_types`.
 */
export function resolvePaymentProcessingFee(
  payment: PmsPaymentFeeInput,
  netAmount: number,
  stripeFeeByPaymentId: Map<string, number>,
): number {
  if (!isStripePmsPayment(payment)) {
    return paymentCarrierFeeAmount(
      netAmount > 0 ? netAmount : Number(payment.amount || 0),
      String(payment.payment_method || ""),
      Number(payment.installments) || 1,
      paymentTypeRow(payment),
    );
  }
  const pid = String(payment.id || "");
  if (pid && stripeFeeByPaymentId.has(pid)) {
    return stripeFeeByPaymentId.get(pid) ?? 0;
  }
  return 0;
}

export function allocateStripeFeesToPmsPayments(
  payments: Array<{
    id: string;
    net: number;
    intentId: string | null;
  }>,
  feeByIntent: Map<string, number>,
  reservationFeeTotal: number,
): Map<string, number> {
  const byPaymentId = new Map<string, number>();
  let assigned = 0;

  for (const row of payments) {
    if (!row.intentId || !feeByIntent.has(row.intentId)) continue;
    const fee = feeByIntent.get(row.intentId) ?? 0;
    if (fee > 0) {
      byPaymentId.set(row.id, fee);
      assigned += fee;
    }
  }

  const unassigned = payments.filter((p) => !byPaymentId.has(p.id) && p.net > 0);
  const remaining = Math.max(0, reservationFeeTotal - assigned);
  if (!unassigned.length || remaining <= 0) return byPaymentId;

  const totalNet = unassigned.reduce((sum, p) => sum + p.net, 0);
  let allocatedCents = 0;
  const targetCents = Math.round(remaining * 100);

  unassigned.forEach((row, index) => {
    const isLast = index === unassigned.length - 1;
    let cents: number;
    if (totalNet <= 0) {
      const per = Math.floor(targetCents / unassigned.length);
      cents = isLast ? targetCents - allocatedCents : per;
    } else {
      cents = isLast
        ? targetCents - allocatedCents
        : Math.floor((targetCents * row.net) / totalNet);
    }
    allocatedCents += cents;
    if (cents > 0) byPaymentId.set(row.id, cents / 100);
  });

  return byPaymentId;
}