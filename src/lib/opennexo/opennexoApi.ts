/** Funções puras OpenNexo (testáveis no frontend). */

export const OPENNEXO_DEFAULT_BASE_URL = "https://chat.agentslabs.cloud";

/** Widget público usa chat.agentslabs.cloud (app.* é legado Chatwoot). */
export function normalizeOpenNexoPublicBaseUrl(raw: string | null | undefined): string {
  let url = String(raw || OPENNEXO_DEFAULT_BASE_URL).trim().replace(/\/$/, "");
  if (!url) url = OPENNEXO_DEFAULT_BASE_URL;
  try {
    const parsed = new URL(url.includes("://") ? url : `https://${url}`);
    if (parsed.hostname.toLowerCase() === "app.agentslabs.cloud") {
      parsed.hostname = "chat.agentslabs.cloud";
    }
    return parsed.origin.replace(/\/$/, "");
  } catch {
    return OPENNEXO_DEFAULT_BASE_URL;
  }
}

export type OpenNexoTemplateRow = {
  id: string;
  name: string;
  language: string;
  status?: string;
  bodyVariableCount?: number;
  providerTemplateId?: string;
  label?: string;
};

export function mapOpenNexoTemplatesPayload(data: unknown): OpenNexoTemplateRow[] {
  const root = data && typeof data === "object" ? (data as Record<string, unknown>) : {};
  const list = Array.isArray(root.data) ? root.data : Array.isArray(data) ? data : [];
  return list
    .map((item) => {
      const row = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
      const id = String(row.id ?? "").trim();
      const displayName = String(row.name ?? row.providerTemplateId ?? id).trim();
      if (!id && !displayName) return null;
      const language = String(row.templateLanguage ?? row.language ?? "pt_BR").trim();
      const templateKey = id || displayName;
      return {
        id: templateKey,
        name: templateKey,
        language,
        status: typeof row.status === "string" ? row.status : undefined,
        bodyVariableCount: typeof row.bodyVariableCount === "number" ? row.bodyVariableCount : undefined,
        providerTemplateId: typeof row.providerTemplateId === "string" ? row.providerTemplateId : undefined,
        label: displayName !== templateKey ? displayName : displayName,
      };
    })
    .filter((t): t is OpenNexoTemplateRow => t !== null);
}

export function buildOpenNexoSendTemplateBody(input: {
  organizationId: string;
  inboxId: string;
  to: string;
  templateId: string;
  bodyParameters: string[];
  inboxType?: "ai" | "human";
  sendToWA?: boolean;
}) {
  const cleanPhone = input.to.replace(/\D/g, "");
  const parameters = input.bodyParameters.map((text) => ({ type: "text" as const, text: String(text ?? "") }));
  return {
    organizationId: input.organizationId,
    inboxId: input.inboxId,
    to: cleanPhone,
    data: {
      templateId: input.templateId,
      sendToWA: input.sendToWA !== false,
      inboxType: input.inboxType === "human" ? "human" : "ai",
      components: parameters.length ? [{ type: "body", parameters }] : [],
    },
  };
}