import { checkPermission } from "@/lib/permissions";
import type { PermissionCheck } from "@/lib/permissions";
import type { EmployeeRole } from "@/hooks/useEmployees";

export const FINANCIAL_BILLED_FEATURE = "financial_billed";

export type BilledPermissionAction =
  | "read"
  | "create"
  | "update"
  | "consolidate"
  | "receive"
  | "reverse";

const FULL_BILLED: Record<BilledPermissionAction, boolean> = {
  read: true,
  create: true,
  update: true,
  consolidate: true,
  receive: true,
  reverse: true,
};

function legacyFinancialGrantsAll(
  role: EmployeeRole | null,
  customPermissions?: Record<string, unknown> | null,
): boolean {
  const customFin = customPermissions?.financial;
  if (customFin === true) return true;
  if (role?.permissions?.financial === true) return true;
  return false;
}

export function canBilledBilling(
  role: EmployeeRole | null,
  action: BilledPermissionAction,
  customPermissions?: Record<string, unknown> | null,
): boolean {
  if (checkPermission(role, FINANCIAL_BILLED_FEATURE, action, customPermissions)) {
    return true;
  }
  if (legacyFinancialGrantsAll(role, customPermissions)) {
    return true;
  }
  if (action === "read" || action === "receive") {
    return checkPermission(role, "financial", "read", customPermissions);
  }
  return false;
}

export function billedPermissionCheck(
  role: EmployeeRole | null,
  customPermissions?: Record<string, unknown> | null,
): Pick<
  PermissionCheck,
  "canAccess" | "canCreate" | "canRead" | "canUpdate"
> & {
  canConsolidate: () => boolean;
  canReceive: () => boolean;
  canReverse: () => boolean;
} {
  return {
    canAccess: (feature, action) =>
      feature === FINANCIAL_BILLED_FEATURE
        ? canBilledBilling(role, (action as BilledPermissionAction) || "read", customPermissions)
        : checkPermission(role, feature, action, customPermissions),
    canRead: () => canBilledBilling(role, "read", customPermissions),
    canCreate: () => canBilledBilling(role, "create", customPermissions),
    canUpdate: () => canBilledBilling(role, "update", customPermissions),
    canConsolidate: () => canBilledBilling(role, "consolidate", customPermissions),
    canReceive: () => canBilledBilling(role, "receive", customPermissions),
    canReverse: () => canBilledBilling(role, "reverse", customPermissions),
  };
}

export const BILLED_PERMISSION_LABELS: Record<BilledPermissionAction, string> = {
  read: "Consultar faturamento corporativo",
  create: "Criar reserva faturada",
  update: "Alterar dados de faturamento",
  consolidate: "Emitir fatura consolidada",
  receive: "Registrar recebimentos",
  reverse: "Estornar recebimentos",
};

export const DEFAULT_BILLED_ACTIONS = Object.keys(FULL_BILLED) as BilledPermissionAction[];