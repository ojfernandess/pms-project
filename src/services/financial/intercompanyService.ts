import { supabase } from "@/integrations/supabase/client";

export type IntercompanyEntry = {
  id: string;
  transfer_pair_id: string;
  from_company_id: string;
  from_company_name: string;
  to_company_id: string;
  to_company_name: string;
  from_bank_account_id: string;
  from_bank_name: string;
  from_account_number: string;
  to_bank_account_id: string;
  to_bank_name: string;
  to_account_number: string;
  amount: number;
  effective_date: string;
  establishment_id_context: string | null;
  establishment_context_name: string | null;
  reference: string | null;
  notes: string | null;
  status: "open" | "settled" | "cancelled";
  created_at: string;
};

export async function listIntercompanyEntries(filters?: {
  status?: IntercompanyEntry["status"] | "all";
  limit?: number;
}): Promise<{ success: boolean; data?: IntercompanyEntry[]; error?: string }> {
  try {
    const { data, error } = await supabase.rpc("list_financial_intercompany_entries", {
      p_status: filters?.status && filters.status !== "all" ? filters.status : null,
      p_limit: filters?.limit ?? 100,
    });
    if (error) throw error;
    return { success: true, data: (data || []) as IntercompanyEntry[] };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return { success: false, error: message };
  }
}

export async function settleIntercompanyEntry(
  entryId: string,
  notes?: string,
): Promise<{ success: boolean; error?: string }> {
  try {
    const { error } = await supabase.rpc("settle_financial_intercompany_entry", {
      p_entry_id: entryId,
      p_notes: notes ?? null,
    });
    if (error) throw error;
    return { success: true };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return { success: false, error: message };
  }
}