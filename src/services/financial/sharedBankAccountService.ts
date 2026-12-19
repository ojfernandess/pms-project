import { supabase } from "@/integrations/supabase/client";
import {
  normalizeJsonbArray,
  parseJsonValue,
  supabaseRpcErrorMessage,
} from "@/lib/supabaseRpcError";

export type BankSharingScope = "exclusive" | "selected" | "company";

export type EstablishmentBankAccount = {
  id: string;
  home_establishment_id: string;
  company_id: string;
  bank_name: string;
  bank_code?: string;
  agency_number: string;
  account_number: string;
  account_digit?: string;
  account_type: string;
  holder_name: string;
  is_active: boolean;
  is_default: boolean;
  sharing_scope: BankSharingScope;
  opening_balance?: number;
  is_shared: boolean;
  is_home: boolean;
};

export type BankAccountStatementMovement = {
  id: string;
  effective_date: string;
  direction: "inflow" | "outflow";
  amount: number;
  payment_method: string | null;
  reference: string | null;
  description: string | null;
  establishment_id: string;
  establishment_name: string;
  reservation_id: string | null;
  accounts_receivable_id: string | null;
  reservation_code: string | null;
};

export type BankAccountStatement = {
  bank_account_id: string;
  start_date: string;
  end_date: string;
  opening_balance: number;
  total_inflows: number;
  total_outflows: number;
  current_balance: number;
  movements: BankAccountStatementMovement[];
};

function parseBankAccountStatement(data: unknown): BankAccountStatement | null {
  const raw = parseJsonValue(data);
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const movements = normalizeJsonbArray<BankAccountStatementMovement>(o.movements);
  if (!o.bank_account_id) return null;
  return {
    bank_account_id: String(o.bank_account_id),
    start_date: String(o.start_date ?? ""),
    end_date: String(o.end_date ?? ""),
    opening_balance: Number(o.opening_balance ?? 0),
    total_inflows: Number(o.total_inflows ?? 0),
    total_outflows: Number(o.total_outflows ?? 0),
    current_balance: Number(o.current_balance ?? 0),
    movements,
  };
}

export function formatBankAccountLabel(account: Pick<EstablishmentBankAccount, "bank_name" | "agency_number" | "account_number" | "is_shared">): string {
  const base = `${account.bank_name} — Ag ${account.agency_number} / Cc ${account.account_number}`;
  return account.is_shared ? `${base} (compartilhada)` : base;
}

export async function listBankAccountsForEstablishment(
  establishmentId: string,
): Promise<{ success: boolean; data?: EstablishmentBankAccount[]; error?: string }> {
  try {
    const { data, error } = await supabase.rpc("list_bank_accounts_for_establishment", {
      p_establishment_id: establishmentId,
    });
    if (error) {
      if (error.code === "PGRST202" || error.message?.includes("list_bank_accounts_for_establishment")) {
        return { success: true, data: [] };
      }
      throw error;
    }
    return { success: true, data: normalizeJsonbArray<EstablishmentBankAccount>(data) };
  } catch (error: unknown) {
    return { success: false, error: supabaseRpcErrorMessage(error) };
  }
}

export async function getBankAccountStatement(
  bankAccountId: string,
  filters?: {
    startDate?: string;
    endDate?: string;
    originEstablishmentId?: string;
  },
): Promise<{ success: boolean; data?: BankAccountStatement; error?: string }> {
  try {
    const { data, error } = await supabase.rpc("get_bank_account_statement", {
      p_bank_account_id: bankAccountId,
      p_start_date: filters?.startDate ?? null,
      p_end_date: filters?.endDate ?? null,
      p_origin_establishment_id: filters?.originEstablishmentId ?? null,
      p_reconciliation_status: null,
    });
    if (error) throw error;
    const statement = parseBankAccountStatement(data);
    if (!statement) {
      return {
        success: false,
        error: "Resposta inválida do extrato (get_bank_account_statement)",
      };
    }
    return { success: true, data: statement };
  } catch (error: unknown) {
    return { success: false, error: supabaseRpcErrorMessage(error) };
  }
}

export type BankAccountSharingConfig = {
  bank_account_id: string;
  home_establishment_id: string;
  company_id: string;
  sharing_scope: BankSharingScope;
  establishment_ids: string[];
  bank_name: string;
  account_number: string;
};

export async function getBankAccountSharing(
  bankAccountId: string,
): Promise<{ success: boolean; data?: BankAccountSharingConfig; error?: string }> {
  try {
    const { data, error } = await supabase.rpc("get_bank_account_sharing", {
      p_bank_account_id: bankAccountId,
    });
    if (error) throw error;
    const raw = data as BankAccountSharingConfig & { establishment_ids?: string[] };
    return {
      success: true,
      data: {
        ...raw,
        establishment_ids: Array.isArray(raw.establishment_ids)
          ? raw.establishment_ids
          : [],
      },
    };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return { success: false, error: message };
  }
}

export async function autoMatchReconciliationToSettlements(args: {
  establishmentId?: string;
  bankAccountId?: string;
}): Promise<{ success: boolean; matched?: number; error?: string }> {
  try {
    const { data, error } = await supabase.rpc("auto_match_bank_reconciliation_to_settlements", {
      p_establishment_id: args.establishmentId ?? null,
      p_bank_account_id: args.bankAccountId ?? null,
    });
    if (error) throw error;
    return { success: true, matched: Number(data ?? 0) };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return { success: false, error: message };
  }
}

export async function registerBankAccountTransfer(params: {
  fromBankAccountId: string;
  toBankAccountId: string;
  amount: number;
  effectiveDate?: string;
  establishmentId?: string;
  reference?: string;
  notes?: string;
  allowIntercompany?: boolean;
}): Promise<{ success: boolean; transferPairId?: string; error?: string }> {
  try {
    const { data, error } = await supabase.rpc("register_bank_account_transfer", {
      p_from_bank_account_id: params.fromBankAccountId,
      p_to_bank_account_id: params.toBankAccountId,
      p_amount: params.amount,
      p_effective_date: params.effectiveDate ?? null,
      p_establishment_id: params.establishmentId ?? null,
      p_reference: params.reference ?? null,
      p_notes: params.notes ?? null,
      p_allow_intercompany: params.allowIntercompany ?? false,
    });
    if (error) throw error;
    return { success: true, transferPairId: data as string };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return { success: false, error: message };
  }
}

export async function saveBankAccountSharing(
  bankAccountId: string,
  sharingScope: BankSharingScope,
  establishmentIds?: string[],
): Promise<{ success: boolean; error?: string }> {
  try {
    const { error } = await supabase.rpc("save_bank_account_sharing", {
      p_bank_account_id: bankAccountId,
      p_sharing_scope: sharingScope,
      p_establishment_ids: establishmentIds?.length ? establishmentIds : null,
    });
    if (error) throw error;
    return { success: true };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return { success: false, error: message };
  }
}