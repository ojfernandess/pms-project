import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import {
  OPENNEXO_DEFAULT_BASE_URL,
  fetchOpenNexoPublicWidgetSettings,
  normalizeOpenNexoPublicBaseUrl,
} from "../_shared/opennexo.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders });
  }
  try {
    const body = await req.json().catch(() => ({}));
    const websiteToken = String((body as { website_token?: string }).website_token ?? "").trim();
    if (!websiteToken || websiteToken.length < 16 || websiteToken.length > 256) {
      return new Response(JSON.stringify({ error: "website_token inválido" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }
    const baseInput = String((body as { base_url?: string }).base_url ?? OPENNEXO_DEFAULT_BASE_URL);
    const fetched = await fetchOpenNexoPublicWidgetSettings(baseInput, websiteToken);
    if (!fetched.ok) {
      return new Response(
        JSON.stringify({
          error: fetched.error,
          base_url: normalizeOpenNexoPublicBaseUrl(baseInput),
        }),
        { status: 502, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }
    return new Response(
      JSON.stringify({ base_url: fetched.baseUrl, settings: fetched.settings }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (e) {
    return new Response(JSON.stringify({ error: (e as Error).message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});