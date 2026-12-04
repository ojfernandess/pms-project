import { useEffect } from "react";
import { OPENNEXO_DEFAULT_BASE_URL } from "@/lib/opennexo/opennexoApi";
import { loadOpenNexoWidget, teardownOpenNexoWidget } from "@/lib/bookingEngineOpenNexoWidget";

export function useBookingEngineOpenNexoChat(input: {
  chatEnabled: boolean;
  chatType: string;
  chatBaseUrl: string | null;
  chatWebsiteToken: string | null;
}) {
  const { chatEnabled, chatType, chatBaseUrl, chatWebsiteToken } = input;

  useEffect(() => {
    if (!chatEnabled || chatType !== "opennexo") {
      teardownOpenNexoWidget();
      return;
    }
    const token = chatWebsiteToken?.trim();
    if (!token) {
      teardownOpenNexoWidget();
      return;
    }
    const base = (chatBaseUrl?.trim() || OPENNEXO_DEFAULT_BASE_URL).replace(/\/$/, "");
    return loadOpenNexoWidget(base, token);
  }, [chatEnabled, chatType, chatBaseUrl, chatWebsiteToken]);
}