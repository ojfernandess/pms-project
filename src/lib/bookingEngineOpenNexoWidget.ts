import { OPENNEXO_DEFAULT_BASE_URL, normalizeOpenNexoPublicBaseUrl } from "@/lib/opennexo/opennexoApi";
import { resolvePmsApiUrl } from "@/lib/runtimeConfig";

declare global {
  interface Window {
    opennexoSDK?: {
      run: (config: {
        websiteToken: string;
        baseUrl: string;
        settings?: Record<string, unknown>;
      }) => void;
    };
  }
}

const LOADER_ATTR = "data-opennexo-widget-loader";

export function teardownOpenNexoWidget(): void {
  document.querySelectorAll(`script[${LOADER_ATTR}]`).forEach((node) => node.remove());
}

async function fetchWidgetSettingsViaPms(
  baseUrl: string,
  websiteToken: string,
): Promise<{ baseUrl: string; settings?: Record<string, unknown> }> {
  const apiBase = resolvePmsApiUrl().replace(/\/$/, "");
  try {
    const res = await fetch(`${apiBase}/functions/v1/opennexo-widget-settings`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ base_url: baseUrl, website_token: websiteToken }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      base_url?: string;
      settings?: Record<string, unknown>;
      error?: string;
    };
    if (res.ok && data.settings) {
      return {
        baseUrl: normalizeOpenNexoPublicBaseUrl(data.base_url || baseUrl),
        settings: data.settings,
      };
    }
  } catch {
    /* fallback sem settings */
  }
  return { baseUrl: normalizeOpenNexoPublicBaseUrl(baseUrl) };
}

function injectWidgetScript(
  BASE_URL: string,
  TOKEN: string,
  settings: Record<string, unknown> | undefined,
  cancelled: () => boolean,
) {
  if (cancelled()) return;
  const rev = settings
    ? `${String(settings.revision ?? "1")}.${String(settings.sdkVersion ?? "1")}`
    : "1";
  const script = document.createElement("script");
  script.setAttribute(LOADER_ATTR, "true");
  script.src = `${BASE_URL}/api/v1/public/widget/opennexo-widget.js?v=${encodeURIComponent(rev)}`;
  script.async = true;
  script.crossOrigin = "anonymous";
  script.onload = () => {
    if (cancelled()) return;
    window.opennexoSDK?.run({
      websiteToken: TOKEN,
      baseUrl: BASE_URL,
      ...(settings ? { settings } : {}),
    });
  };
  script.onerror = () => {
    console.error("[OpenNexo] Falha ao carregar opennexo-widget.js em", BASE_URL);
  };
  const first = document.getElementsByTagName("script")[0];
  if (first?.parentNode) {
    first.parentNode.insertBefore(script, first);
  } else {
    document.head.appendChild(script);
  }
}

/** Carrega o widget OpenNexo (settings via proxy PMS para evitar CORS). */
export function loadOpenNexoWidget(baseUrl: string, websiteToken: string): () => void {
  teardownOpenNexoWidget();
  const TOKEN = websiteToken.trim();
  if (!TOKEN) return () => teardownOpenNexoWidget();

  let cancelled = false;
  const isCancelled = () => cancelled;

  void (async () => {
    const initialBase = normalizeOpenNexoPublicBaseUrl(baseUrl || OPENNEXO_DEFAULT_BASE_URL);
    const { baseUrl: resolvedBase, settings } = await fetchWidgetSettingsViaPms(initialBase, TOKEN);
    injectWidgetScript(resolvedBase, TOKEN, settings, isCancelled);
  })();

  return () => {
    cancelled = true;
    teardownOpenNexoWidget();
  };
}