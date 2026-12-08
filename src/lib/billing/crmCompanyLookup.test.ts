import { describe, expect, it } from "vitest";
import {
  filterCrmCompaniesForLookup,
  isCnpjNameSearch,
  stripDocumentDigits,
  clientMatchesDocumentQuery,
  canSubmitDocumentSearch,
} from "./crmCompanyLookup";
import type { CrmB2bCompany } from "@/lib/crm/crmAdvanced";

const companies: CrmB2bCompany[] = [
  {
    id: "1",
    company_id: "t",
    legal_name: "Hotelaria ABC Ltda",
    trade_name: "ABC Hotéis",
    document_number: "12.345.678/0001-99",
    partner_type: "corporate",
    email: null,
    phone: null,
    commercial_owner: null,
    notes: null,
    is_active: true,
  },
  {
    id: "2",
    company_id: "t",
    legal_name: "Outra Empresa SA",
    trade_name: null,
    document_number: "98765432000111",
    partner_type: "corporate",
    email: null,
    phone: null,
    commercial_owner: null,
    notes: null,
    is_active: false,
  },
];

describe("crmCompanyLookup", () => {
  it("stripDocumentDigits removes mask", () => {
    expect(stripDocumentDigits("12.345.678/0001-99")).toBe("12345678000199");
  });

  it("detects name search", () => {
    expect(isCnpjNameSearch("ABC Hotéis")).toBe(true);
    expect(isCnpjNameSearch("12.345.678/0001-99")).toBe(false);
    expect(isCnpjNameSearch("12345678")).toBe(false);
  });

  it("filters CRM companies by CNPJ or name", () => {
    expect(filterCrmCompaniesForLookup(companies, "12345678000199")).toHaveLength(1);
    expect(filterCrmCompaniesForLookup(companies, "ABC")).toHaveLength(1);
    expect(filterCrmCompaniesForLookup(companies, "Outra")).toHaveLength(0);
  });

  it("matches clients with normalized CNPJ", () => {
    expect(
      clientMatchesDocumentQuery(
        { document_type: "CNPJ", document_number: "12.345.678/0001-99", full_name: "X" },
        "CNPJ",
        "12345678000199",
      ),
    ).toBe(true);
  });

  it("validates search submit rules", () => {
    expect(canSubmitDocumentSearch("CNPJ", "ABC")).toBe(true);
    expect(canSubmitDocumentSearch("CNPJ", "12345678")).toBe(true);
    expect(canSubmitDocumentSearch("CNPJ", "123")).toBe(false);
    expect(canSubmitDocumentSearch("CPF", "12345")).toBe(true);
  });
});