import type { CrmB2bCompany } from "@/lib/crm/crmAdvanced";

export function stripDocumentDigits(value: string): string {
  return value.replace(/\D/g, "");
}

/** Busca por razão social / nome fantasia (texto com letras). */
export function isCnpjNameSearch(term: string): boolean {
  return /[a-zA-ZÀ-ú]/.test(term);
}

export function escapeIlikePattern(term: string): string {
  return term.replace(/[%_\\]/g, "\\$&");
}

export function filterCrmCompaniesForLookup(
  companies: CrmB2bCompany[],
  query: string,
): CrmB2bCompany[] {
  const trimmed = query.trim();
  if (!trimmed) return [];

  const qLower = trimmed.toLowerCase();
  const digits = stripDocumentDigits(trimmed);
  const nameSearch = isCnpjNameSearch(trimmed);

  return companies.filter((company) => {
    if (company.is_active === false) return false;

    const legal = (company.legal_name || "").toLowerCase();
    const trade = (company.trade_name || "").toLowerCase();
    const docDigits = stripDocumentDigits(company.document_number || "");

    if (nameSearch) {
      return legal.includes(qLower) || trade.includes(qLower);
    }

    if (digits.length >= 8) {
      return docDigits.length > 0 && docDigits.includes(digits);
    }

    return false;
  });
}

export function crmCompanyDisplayName(company: CrmB2bCompany): string {
  return (company.trade_name || company.legal_name || "Empresa").trim();
}

export function financialDataFromCrmCompany(company: CrmB2bCompany) {
  return {
    full_name: crmCompanyDisplayName(company),
    email: company.email || "",
    phone: company.phone || "",
    document_number: company.document_number || "",
    document_type: "CNPJ" as const,
  };
}

export function resolveCrmBillingClientId(
  company: CrmB2bCompany,
  establishmentId: string | null | undefined,
): string | null {
  const links = company.billing_clients ?? [];
  if (!establishmentId) {
    return links[0]?.client_id ?? null;
  }
  const hit = links.find((b) => b.establishment_id === establishmentId);
  return hit?.client_id ?? null;
}

export function clientMatchesDocumentQuery(
  client: { document_number?: string | null; full_name?: string | null; document_type?: string | null },
  documentType: string,
  rawQuery: string,
): boolean {
  if ((client.document_type || "") !== documentType) return false;

  if (documentType === "CNPJ") {
    const digits = stripDocumentDigits(rawQuery);
    const clientDigits = stripDocumentDigits(client.document_number || "");
    if (isCnpjNameSearch(rawQuery)) {
      const q = rawQuery.trim().toLowerCase();
      return (client.full_name || "").toLowerCase().includes(q);
    }
    if (digits.length >= 8) {
      return clientDigits.length > 0 && clientDigits.includes(digits);
    }
    return client.document_number === rawQuery;
  }

  return client.document_number === rawQuery;
}

export function canSubmitDocumentSearch(documentType: string, rawQuery: string): boolean {
  const trimmed = rawQuery.trim();
  if (!trimmed) return false;

  if (documentType === "CNPJ") {
    if (isCnpjNameSearch(trimmed)) return trimmed.length >= 3;
    const digits = stripDocumentDigits(trimmed);
    return digits.length >= 8;
  }

  return trimmed.length >= 5;
}