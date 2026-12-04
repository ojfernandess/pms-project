import { Injectable } from "@nestjs/common";
import { OPENNEXO_DEFAULT_BASE_URL, normalizeOpenNexoPublicBaseUrl } from "../lib/opennexo.client";

@Injectable()
export class OpenNexoWidgetService {
  async fetchSettings(body: unknown): Promise<{ status: number; body: unknown }> {
    const record = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
    const websiteToken = String(record.website_token ?? "").trim();
    if (!websiteToken || websiteToken.length < 16 || websiteToken.length > 256) {
      return { status: 400, body: { error: "website_token inválido" } };
    }
    const baseUrl = normalizeOpenNexoPublicBaseUrl(String(record.base_url ?? OPENNEXO_DEFAULT_BASE_URL));
    if (!baseUrl) {
      return { status: 400, body: { error: "base_url inválida" } };
    }
    try {
      const url = `${baseUrl}/api/v1/public/widget/${encodeURIComponent(websiteToken)}/settings`;
      const response = await fetch(url, {
        headers: { Accept: "application/json" },
      });
      const text = await response.text();
      let parsed: unknown = null;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        parsed = { raw: text };
      }
      if (!response.ok) {
        return {
          status: response.status >= 400 && response.status < 600 ? response.status : 502,
          body: {
            error: "Falha ao obter settings do OpenNexo",
            base_url: baseUrl,
            upstream_status: response.status,
            detail: parsed,
          },
        };
      }
      return { status: 200, body: { base_url: baseUrl, settings: parsed } };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Erro desconhecido";
      return { status: 502, body: { error: message, base_url: baseUrl } };
    }
  }
}