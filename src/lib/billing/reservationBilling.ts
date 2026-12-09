import { addDays, format, parseISO, isValid } from "date-fns";
import type { CrmCompanyCommercialTerms } from "@/lib/billing/crmCompanyCommercialTerms";
import { resolvePaymentTermDays } from "@/lib/billing/crmCompanyCommercialTerms";

export type ReservationBillingMode = "prepaid" | "invoiced" | "mixed";

export type BillingPayer = "guest" | "company";

export type CompanyBillingStatus =
  | "awaiting"
  | "invoiced"
  | "nothing_to_invoice"
  | "received"
  | "partial"
  | "overdue";

export type ReservationBillingDetails = {
  allocation?: Record<string, BillingPayer>;
  payment_term_days?: number;
  due_date?: string | null;
  purchase_order?: string | null;
  cost_center?: string | null;
  billing_notes?: string | null;
  company_receivable_id?: string | null;
  company_billing_status?: CompanyBillingStatus | string | null;
  transferred_at?: string | null;
  company_portion?: number;
};

export type BillingFeeLine = {
  key: string;
  label: string;
  amount: number;
};

export function isBilledReservationMode(mode: ReservationBillingMode | string | null | undefined): boolean {
  return mode === "invoiced" || mode === "mixed";
}

export function defaultAllocationForFees(
  baseAmount: number,
  fees: BillingFeeLine[],
  mode: ReservationBillingMode,
): Record<string, BillingPayer> {
  const allocation: Record<string, BillingPayer> = {};
  const payer: BillingPayer = mode === "prepaid" ? "guest" : "company";
  if (baseAmount > 0.009) allocation.base = payer;
  fees.forEach((f) => {
    if (f.amount > 0.009) allocation[f.key] = payer;
  });
  return allocation;
}

export function parseReservationBillingDetails(raw: unknown): ReservationBillingDetails {
  if (!raw || typeof raw !== "object") return {};
  const o = raw as Record<string, unknown>;
  const allocation =
    o.allocation && typeof o.allocation === "object"
      ? (o.allocation as Record<string, BillingPayer>)
      : undefined;
  return {
    allocation,
    payment_term_days:
      typeof o.payment_term_days === "number"
        ? o.payment_term_days
        : typeof o.payment_term_days === "string"
          ? Number(o.payment_term_days) || undefined
          : undefined,
    due_date: typeof o.due_date === "string" ? o.due_date : null,
    purchase_order: typeof o.purchase_order === "string" ? o.purchase_order : null,
    cost_center: typeof o.cost_center === "string" ? o.cost_center : null,
    billing_notes: typeof o.billing_notes === "string" ? o.billing_notes : null,
    company_receivable_id:
      typeof o.company_receivable_id === "string" ? o.company_receivable_id : null,
    company_billing_status:
      typeof o.company_billing_status === "string" ? o.company_billing_status : null,
    transferred_at: typeof o.transferred_at === "string" ? o.transferred_at : null,
    company_portion:
      typeof o.company_portion === "number"
        ? o.company_portion
        : typeof o.company_portion === "string"
          ? Number(o.company_portion) || undefined
          : undefined,
  };
}

const COMPANY_STATUS_LABEL: Record<string, string> = {
  awaiting: "Aguardando checkout",
  invoiced: "Faturado (AR empresa)",
  nothing_to_invoice: "Sem valor a faturar",
  received: "Recebido",
  partial: "Parcialmente recebido",
  overdue: "Vencido",
  pending: "Pendente",
  paid: "Quitado",
};

export function companyBillingStatusLabel(status: string | null | undefined): string {
  if (!status) return COMPANY_STATUS_LABEL.awaiting;
  return COMPANY_STATUS_LABEL[status] || status;
}

export function buildBillingDetailsPayload(input: {
  allocation: Record<string, BillingPayer>;
  paymentTermDays: number;
  dueDate?: string;
  purchaseOrder?: string;
  costCenter?: string;
  billingNotes?: string;
}): ReservationBillingDetails {
  return {
    allocation: input.allocation,
    payment_term_days: input.paymentTermDays,
    due_date: input.dueDate || null,
    purchase_order: input.purchaseOrder?.trim() || null,
    cost_center: input.costCenter?.trim() || null,
    billing_notes: input.billingNotes?.trim() || null,
  };
}

export function suggestDueDate(
  checkinDate: string | null | undefined,
  terms: CrmCompanyCommercialTerms,
  overrideIsoDate?: string,
): string {
  if (overrideIsoDate && isValid(parseISO(overrideIsoDate))) return overrideIsoDate;
  const days = resolvePaymentTermDays(terms);
  const base = checkinDate && isValid(parseISO(checkinDate)) ? parseISO(checkinDate) : new Date();
  return format(addDays(base, days), "yyyy-MM-dd");
}

export type BillingSplitSummary = {
  companyAmount: number;
  guestAmount: number;
  total: number;
  paidAmount: number;
  guestBalance: number;
  companyBalance: number;
};

export function computeReservationBillingSplit(input: {
  billingMode: ReservationBillingMode;
  allocation: Record<string, BillingPayer>;
  baseAmount: number;
  fees: BillingFeeLine[];
  paidAmount: number;
}): BillingSplitSummary {
  const { billingMode, allocation, baseAmount, fees, paidAmount } = input;
  let companyAmount = 0;
  let guestAmount = 0;

  const assign = (key: string, amount: number) => {
    if (amount <= 0) return;
    const payer =
      billingMode === "prepaid"
        ? "guest"
        : allocation[key] === "guest"
          ? "guest"
          : "company";
    if (payer === "company") companyAmount += amount;
    else guestAmount += amount;
  };

  assign("base", Math.max(0, baseAmount));
  fees.forEach((f) => assign(f.key, Math.max(0, f.amount)));

  companyAmount = Math.round(companyAmount * 100) / 100;
  guestAmount = Math.round(guestAmount * 100) / 100;
  const total = Math.round((companyAmount + guestAmount) * 100) / 100;
  const paid = Math.max(0, Math.round(paidAmount * 100) / 100);

  // Pagamentos na reserva quitam primeiro a parte do hóspede (comportamento atual de paid_amount)
  const guestPaid = Math.min(paid, guestAmount);
  const guestBalance = Math.max(0, Math.round((guestAmount - guestPaid) * 100) / 100);
  const companyBalance = companyAmount;

  return {
    companyAmount,
    guestAmount,
    total,
    paidAmount: paid,
    guestBalance,
    companyBalance,
  };
}

export function validateBillingBeforeSave(input: {
  billingMode: ReservationBillingMode;
  crmCompanyId: string | null;
  hasGuestDistinct: boolean;
  guestName?: string;
}): string | null {
  if (!isBilledReservationMode(input.billingMode)) return null;
  if (!input.crmCompanyId) return "Selecione a empresa responsável pelo faturamento.";
  if (!input.hasGuestDistinct && !input.guestName?.trim()) {
    return "Informe o hóspede da reserva. Com faturamento, a empresa é o responsável financeiro.";
  }
  return null;
}