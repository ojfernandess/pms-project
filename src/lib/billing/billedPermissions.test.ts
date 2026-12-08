import { describe, expect, it } from "vitest";
import { canBilledBilling } from "@/lib/billing/billedPermissions";
import type { EmployeeRole } from "@/hooks/useEmployees";

const roleWith = (permissions: Record<string, unknown>): EmployeeRole => ({
  id: "1",
  name: "Test",
  code: "test",
  description: null,
  permissions,
  created_at: "",
  updated_at: "",
});

describe("billedPermissions", () => {
  it("financial_billed consolidate explícito", () => {
    const role = roleWith({
      financial_billed: { read: true, consolidate: true, receive: false },
    });
    expect(canBilledBilling(role, "consolidate")).toBe(true);
    expect(canBilledBilling(role, "receive")).toBe(false);
  });

  it("fallback financial true libera ações legadas", () => {
    const role = roleWith({ financial: true });
    expect(canBilledBilling(role, "receive")).toBe(true);
  });

  it("financial read permite apenas read/receive via fallback parcial", () => {
    const role = roleWith({ financial: { read: true } });
    expect(canBilledBilling(role, "read")).toBe(true);
    expect(canBilledBilling(role, "consolidate")).toBe(false);
  });
});