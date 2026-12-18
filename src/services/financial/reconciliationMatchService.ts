import { supabase } from "@/integrations/supabase/client";

export type SettlementReconciliationCandidate = {
  id: string;
  establishment_id: string;
  establishment_name: string;
  direction: "receipt" | "disbursement";
  amount: number;
  effective_date: string;
  payment_method: string | null;
  reference: string | null;
  accounts_receivable_id: string | null;
  accounts_payable_id: string | null;
  receivable_description: string | null;
  score: number;
};

export async function listSettlementsForManualReconciliation(
  reconciliationId: string,
): Promise<{ success: boolean; data?: SettlementReconciliationCandidate[]; error?: string }> {
  try {
    const { data, error } = await supabase.rpc("list_settlements_for_manual_reconciliation", {
      p_reconciliation_id: reconciliationId,
    });
    if (error) throw error;
    return { success: true, data: (data || []) as SettlementReconciliationCandidate[] };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return { success: false, error: message };
  }
}

export async function manualMatchReconciliationToSettlement(
  reconciliationId: string,
  settlementId: string,
): Promise<{ success: boolean; error?: string }> {
  try {
    const { error } = await supabase.rpc("manual_match_bank_reconciliation_settlement", {
      p_reconciliation_id: reconciliationId,
      p_settlement_id: settlementId,
    });
    if (error) throw error;
    return { success: true };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return { success: false, error: message };
  }
}