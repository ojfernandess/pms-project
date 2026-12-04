import { OPENNEXO_DEFAULT_BASE_URL } from "@/lib/opennexo/opennexoApi";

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

/** Carrega o widget OpenNexo conforme script oficial (settings + opennexo-widget.js). */
export function loadOpenNexoWidget(baseUrl: string, websiteToken: string): () => void {
  teardownOpenNexoWidget();
  const BASE_URL = (baseUrl || OPENNEXO_DEFAULT_BASE_URL).replace(/\/$/, "");
  const TOKEN = websiteToken.trim();
  if (!TOKEN) return () => teardownOpenNexoWidget();

  let cancelled = false;

  const injectWidgetScript = (settings?: Record<string, unknown>) => {
    if (cancelled) return;
    const rev = settings
      ? `${String(settings.revision ?? "1")}.${String(settings.sdkVersion ?? "1")}`
      : "1";
    const script = document.createElement("script");
    script.setAttribute(LOADER_ATTR, "true");
    script.src = `${BASE_URL}/api/v1/public/widget/opennexo-widget.js?v=${encodeURIComponent(rev)}`;
    script.async = true;
    script.onload = () => {
      if (cancelled) return;
      window.opennexoSDK?.run({
        websiteToken: TOKEN,
        baseUrl: BASE_URL,
        ...(settings ? { settings } : {}),
      });
    };
    script.onerror = () => {
      console.error("[OpenNexo] Falha ao carregar opennexo-widget.js");
    };
    const first = document.getElementsByTagName("script")[0];
    if (first?.parentNode) {
      first.parentNode.insertBefore(script, first);
    } else {
      document.head.appendChild(script);
    }
  };

  fetch(`${BASE_URL}/api/v1/public/widget/${encodeURIComponent(TOKEN)}/settings`)
    .then((res) => {
      if (!res.ok) throw new Error("settings");
      return res.json() as Promise<Record<string, unknown>>;
    })
    .then((settings) => injectWidgetScript(settings))
    .catch(() => injectWidgetScript());

  return () => {
    cancelled = true;
    teardownOpenNexoWidget();
  };
}