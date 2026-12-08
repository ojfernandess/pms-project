import { supabase } from "@/integrations/supabase/client";

export type ConsolidatableReceivable = {
  receivable_id: string;
  reservation_id: string;
  amount: number;
  paid_amount: number;
  open_balance: number;
  due_date: string;
  status: string;
  reservation_code: string;
  checkin_date: string;
  checkout_date: string;
  guest_name: string | null;
};

export type CreateConsolidatedInvoiceResult = {
  billed_invoice_id: string;
  accounts_receivable_id: string;
  document_number: string;
  total_amount: number;
  due_date: string;
};

function parseMoney(v: unknown): number {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

export async function listCompanyReceivablesForConsolidation(
  establishmentId: string,
  crmCompanyId: string,
): Promise<{ success: boolean; data?: ConsolidatableReceivable[]; error?: string }> {
  try {
    const { data, error } = await supabase.rpc("list_company_receivables_for_consolidation", {
      p_establishment_id: establishmentId,
      p_crm_company_id: crmCompanyId,
    });
    if (error) throw error;
    let rows: Record<string, unknown>[] = [];
    if (Array.isArray(data)) {
      rows = data as Record<string, unknown>[];
    } else if (data && typeof data === "object") {
      rows = data as Record<string, unknown>[];
    } else if (typeof data === "string") {
      try {
        rows = JSON.parse(data) as Record<string, unknown>[];
      } catch {
        rows = [];
      }
    }
    const normalized = rows.map((r) => ({
      receivable_id: String(r.receivable_id),
      reservation_id: String(r.reservation_id),
      amount: parseMoney(r.amount),
      paid_amount: parseMoney(r.paid_amount),
      open_balance: parseMoney(r.open_balance),
      due_date: String(r.due_date),
      status: String(r.status),
      reservation_code: String(r.reservation_code),
      checkin_date: String(r.checkin_date),
      checkout_date: String(r.checkout_date),
      guest_name: r.guest_name != null ? String(r.guest_name) : null,
    }));
    return { success: true, data: normalized };
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : String(e);
    return { success: false, error: message };
  }
}

export async function createConsolidatedBilledInvoice(args: {
  establishmentId: string;
  crmCompanyId: string;
  receivableIds: string[];
  issueDate?: string;
  dueDate?: string;
  notes?: string;
}): Promise<{ success: boolean; data?: CreateConsolidatedInvoiceResult; error?: string }> {
  try {
    const { data, error } = await supabase.rpc("create_consolidated_billed_invoice", {
      p_establishment_id: args.establishmentId,
      p_crm_company_id: args.crmCompanyId,
      p_receivable_ids: args.receivableIds,
      p_issue_date: args.issueDate ?? null,
      p_due_date: args.dueDate ?? null,
      p_notes: args.notes ?? null,
      p_actor_id: null,
    });
    if (error) throw error;
    const o = (data ?? {}) as Record<string, unknown>;
    return {
      success: true,
      data: {
        billed_invoice_id: String(o.billed_invoice_id),
        accounts_receivable_id: String(o.accounts_receivable_id),
        document_number: String(o.document_number),
        total_amount: parseMoney(o.total_amount),
        due_date: String(o.due_date),
      },
    };
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : String(e);
    return { success: false, error: message };
  }
}

export async function getConsolidatedBilledInvoice(
  invoiceId: string,
): Promise<{ success: boolean; data?: Record<string, unknown>; error?: string }> {
  try {
    const { data, error } = await supabase.rpc("get_consolidated_billed_invoice", {
      p_invoice_id: invoiceId,
    });
    if (error) throw error;
    return { success: true, data: data as Record<string, unknown> };
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : String(e);
    return { success: false, error: message };
  }
}

/** Títulos filhos já absorvidos em fatura consolidada — ocultar da listagem principal. */
export function isReceivableHiddenByConsolidation(metadata?: Record<string, unknown> | null): boolean {
  if (!metadata) return false;
  return Boolean(metadata.billed_invoice_id && metadata.consolidated_parent_receivable_id);
}