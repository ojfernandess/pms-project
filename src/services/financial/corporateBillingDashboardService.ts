import { supabase } from "@/integrations/supabase/client";

export type CorporateBillingCompanyRow = {
  crm_company_id: string | null;
  company_name: string;
  invoice_count: number;
  total_billed: number;
  total_received: number;
  total_pending: number;
  total_overdue: number;
};

export type CorporateBillingMonthRow = {
  month: string;
  invoiced: number;
  received: number;
};

export type CorporateBillingDashboard = {
  establishment_id: string;
  date_from: string;
  date_to: string;
  total_invoiced_period: number;
  total_received_settlements_period: number;
  total_received_on_titles_period: number;
  total_pending: number;
  total_overdue: number;
  open_title_count: number;
  partial_count: number;
  titles_issued_period: number;
  reservations_billed_checkout_period: number;
  consolidated_invoices_period: number;
  companies_with_balance: number;
  by_month: CorporateBillingMonthRow[];
  by_company: CorporateBillingCompanyRow[];
};

function num(v: unknown): number {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

export async function fetchCorporateBillingDashboard(
  establishmentId: string,
  dateFrom: string,
  dateTo: string,
): Promise<{ success: boolean; data?: CorporateBillingDashboard; error?: string }> {
  try {
    const { data, error } = await supabase.rpc("get_corporate_billing_dashboard", {
      p_establishment_id: establishmentId,
      p_date_from: dateFrom,
      p_date_to: dateTo,
    });
    if (error) throw error;
    const raw = (data ?? {}) as Record<string, unknown>;
    return {
      success: true,
      data: {
        establishment_id: String(raw.establishment_id),
        date_from: String(raw.date_from),
        date_to: String(raw.date_to),
        total_invoiced_period: num(raw.total_invoiced_period),
        total_received_settlements_period: num(raw.total_received_settlements_period),
        total_received_on_titles_period: num(raw.total_received_on_titles_period),
        total_pending: num(raw.total_pending),
        total_overdue: num(raw.total_overdue),
        open_title_count: num(raw.open_title_count),
        partial_count: num(raw.partial_count),
        titles_issued_period: num(raw.titles_issued_period),
        reservations_billed_checkout_period: num(raw.reservations_billed_checkout_period),
        consolidated_invoices_period: num(raw.consolidated_invoices_period),
        companies_with_balance: num(raw.companies_with_balance),
        by_month: ((raw.by_month as unknown[]) || []).map((row) => {
          const r = row as Record<string, unknown>;
          return {
            month: String(r.month),
            invoiced: num(r.invoiced),
            received: num(r.received),
          };
        }),
        by_company: ((raw.by_company as unknown[]) || []).map((row) => {
          const r = row as Record<string, unknown>;
          return {
            crm_company_id: r.crm_company_id != null ? String(r.crm_company_id) : null,
            company_name: String(r.company_name),
            invoice_count: num(r.invoice_count),
            total_billed: num(r.total_billed),
            total_received: num(r.total_received),
            total_pending: num(r.total_pending),
            total_overdue: num(r.total_overdue),
          };
        }),
      },
    };
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : String(e);
    return { success: false, error: message };
  }
}