/** Cliente HTTP OpenNexo / Agents Labs — espelho de supabase/functions/_shared/opennexo.ts */

export const OPENNEXO_DEFAULT_BASE_URL = "https://chat.agentslabs.cloud";

/** URL pública do widget: chat.* (não app.* do Chatwoot legado). */
export function normalizeOpenNexoPublicBaseUrl(raw: string | null | undefined): string {
  let url = String(raw || OPENNEXO_DEFAULT_BASE_URL).trim().replace(/\/$/, "");
  if (!url) url = OPENNEXO_DEFAULT_BASE_URL;
  try {
    const parsed = new URL(url.includes("://") ? url : `https://${url}`);
    const host = parsed.hostname.toLowerCase();
    if (host === "app.agentslabs.cloud") {
      parsed.hostname = "chat.agentslabs.cloud";
    }
    return parsed.origin.replace(/\/$/, "");
  } catch {
    return OPENNEXO_DEFAULT_BASE_URL;
  }
}

export async function fetchOpenNexoPublicWidgetSettings(
  baseUrl: string,
  websiteToken: string,
): Promise<{ ok: true; settings: Record<string, unknown>; baseUrl: string } | { ok: false; error: string }> {
  const base = normalizeOpenNexoPublicBaseUrl(baseUrl);
  const token = websiteToken.trim();
  if (!token) return { ok: false, error: "token ausente" };
  try {
    const res = await fetch(`${base}/api/v1/public/widget/${encodeURIComponent(token)}/settings`, {
      headers: { Accept: "application/json" },
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const msg =
        (typeof data.message === "string" && data.message) ||
        (typeof data.error === "string" && data.error) ||
        `HTTP ${res.status}`;
      return { ok: false, error: msg };
    }
    return { ok: true, settings: data, baseUrl: base };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export type OpenNexoChannelConfig = {
  base_url?: string;
  api_token?: string;
  organization_id?: string;
  inbox_id?: string;
  inbox_type?: "ai" | "human";
  send_to_wa?: boolean;
};

export type OpenNexoTemplateRow = {
  id: string;
  name: string;
  language: string;
  status?: string;
  bodyVariableCount?: number;
  providerTemplateId?: string;
  label?: string;
};

export function openNexoBaseUrl(config: OpenNexoChannelConfig): string {
  const raw = String(config.base_url || OPENNEXO_DEFAULT_BASE_URL).trim();
  return raw.replace(/\/$/, "");
}

export function openNexoHeaders(config: OpenNexoChannelConfig): Record<string, string> {
  const token = String(config.api_token || "").trim();
  return {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };
}

export function mapOpenNexoTemplatesPayload(data: unknown): OpenNexoTemplateRow[] {
  const root = data && typeof data === "object" ? (data as Record<string, unknown>) : {};
  const list = Array.isArray(root.data) ? root.data : Array.isArray(data) ? data : [];
  const out: OpenNexoTemplateRow[] = [];
  for (const item of list) {
    const row = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
    const id = String(row.id ?? "").trim();
    const displayName = String(row.name ?? row.providerTemplateId ?? id).trim();
    if (!id && !displayName) continue;
    const language = String(row.templateLanguage ?? row.language ?? "pt_BR").trim();
    const templateKey = id || displayName;
    out.push({
      id: templateKey,
      name: templateKey,
      language,
      status: typeof row.status === "string" ? row.status : undefined,
      bodyVariableCount: typeof row.bodyVariableCount === "number" ? row.bodyVariableCount : undefined,
      providerTemplateId: typeof row.providerTemplateId === "string" ? row.providerTemplateId : undefined,
      label: displayName !== templateKey ? displayName : displayName,
    });
  }
  return out;
}

export async function fetchOpenNexoTemplates(
  config: OpenNexoChannelConfig,
): Promise<{ ok: true; templates: OpenNexoTemplateRow[] } | { ok: false; error: string }> {
  const token = String(config.api_token || "").trim();
  if (!token) return { ok: false, error: "OpenNexo: token de API ausente" };
  const base = openNexoBaseUrl(config);
  const inboxId = String(config.inbox_id || "").trim();
  const qs = inboxId ? `?inboxId=${encodeURIComponent(inboxId)}` : "";
  try {
    const res = await fetch(`${base}/api/v1/templates${qs}`, { headers: openNexoHeaders(config) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const record = data as Record<string, unknown>;
      const msg =
        (typeof record.message === "string" && record.message) ||
        (typeof record.error === "string" && record.error) ||
        res.statusText;
      return { ok: false, error: String(msg) };
    }
    return { ok: true, templates: mapOpenNexoTemplatesPayload(data) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function sendOpenNexoTemplate(
  config: OpenNexoChannelConfig,
  to: string,
  templateId: string,
  bodyParameters: string[],
): Promise<{ ok: boolean; externalId?: string; error?: string }> {
  const token = String(config.api_token || "").trim();
  const organizationId = String(config.organization_id || "").trim();
  const inboxId = String(config.inbox_id || "").trim();
  if (!token || !organizationId || !inboxId || !to || !templateId) {
    return { ok: false, error: "OpenNexo: config, destinatário ou template ausente" };
  }
  const cleanPhone = to.replace(/\D/g, "");
  const inboxType = config.inbox_type === "human" ? "human" : "ai";
  const sendToWA = config.send_to_wa !== false;
  const parameters = bodyParameters.map((text) => ({ type: "text" as const, text: String(text ?? "") }));
  const body = {
    organizationId,
    inboxId,
    to: cleanPhone,
    data: {
      templateId,
      sendToWA,
      inboxType,
      components: parameters.length ? [{ type: "body", parameters }] : [],
    },
  };
  try {
    const res = await fetch(`${openNexoBaseUrl(config)}/api/v1/sendTemplate`, {
      method: "POST",
      headers: openNexoHeaders(config),
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const msg =
        (typeof data.message === "string" && data.message) ||
        (typeof data.error === "string" && data.error) ||
        res.statusText;
      return { ok: false, error: String(msg) };
    }
    const messageId = data.messageId ?? data.id;
    return {
      ok: data.ok !== false,
      externalId: messageId != null ? String(messageId) : undefined,
      error: data.ok === false ? String(data.message || "Falha no envio OpenNexo") : undefined,
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function sendOpenNexoText(
  config: OpenNexoChannelConfig,
  to: string,
  message: string,
  contactName?: string,
): Promise<{ ok: boolean; externalId?: string; error?: string }> {
  const token = String(config.api_token || "").trim();
  const inboxId = String(config.inbox_id || "").trim();
  if (!token || !inboxId || !to || !message.trim()) {
    return { ok: false, error: "OpenNexo: config, destinatário ou mensagem ausente" };
  }
  const cleanPhone = to.replace(/\D/g, "");
  const phoneE164 = to.startsWith("+") ? to : `+${cleanPhone}`;
  const base = openNexoBaseUrl(config);
  const headers = openNexoHeaders(config);
  try {
    const contactRes = await fetch(`${base}/api/v1/contacts`, {
      method: "POST",
      headers,
      body: JSON.stringify({ phone: phoneE164, name: contactName?.trim() || "Hóspede" }),
    });
    const contactData = (await contactRes.json().catch(() => ({}))) as Record<string, unknown>;
    if (!contactRes.ok) {
      const msg =
        (typeof contactData.message === "string" && contactData.message) ||
        (typeof contactData.error === "string" && contactData.error) ||
        contactRes.statusText;
      return { ok: false, error: String(msg) };
    }
    const contactId = contactData.id;
    if (!contactId) return { ok: false, error: "OpenNexo: contacto não criado" };
    const msgRes = await fetch(`${base}/api/v1/messages`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        contactId: String(contactId),
        inboxId,
        type: "TEXT",
        body: message,
        isPrivate: false,
      }),
    });
    const msgData = (await msgRes.json().catch(() => ({}))) as Record<string, unknown>;
    if (!msgRes.ok) {
      const msg =
        (typeof msgData.message === "string" && msgData.message) ||
        (typeof msgData.error === "string" && msgData.error) ||
        msgRes.statusText;
      return { ok: false, error: String(msg) };
    }
    const messageId = msgData.id ?? msgData.messageId;
    return { ok: true, externalId: messageId != null ? String(messageId) : undefined };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}