import { describe, expect, it } from "vitest";
import { formatBankAccountLabel } from "@/services/financial/sharedBankAccountService";

describe("shared bank account labels", () => {
  it("marca conta compartilhada no rótulo", () => {
    expect(
      formatBankAccountLabel({
        bank_name: "Itaú",
        agency_number: "1234",
        account_number: "56789",
        is_shared: true,
      }),
    ).toContain("compartilhada");
  });
});