import { describe, expect, it } from "vitest";
import {
  buildOpenNexoSendTemplateBody,
  mapOpenNexoTemplatesPayload,
  normalizeOpenNexoPublicBaseUrl,
} from "./opennexoApi";

describe("mapOpenNexoTemplatesPayload", () => {
  it("mapeia lista data[] da API", () => {
    const rows = mapOpenNexoTemplatesPayload({
      data: [
        {
          id: "tpl-uuid",
          name: "pedido_confirmado",
          templateLanguage: "pt_BR",
          bodyVariableCount: 2,
          providerTemplateId: "pedido_confirmado",
        },
      ],
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].name).toBe("tpl-uuid");
    expect(rows[0].language).toBe("pt_BR");
    expect(rows[0].label).toBe("pedido_confirmado");
  });
});

describe("normalizeOpenNexoPublicBaseUrl", () => {
  it("converte app.agentslabs.cloud para chat.agentslabs.cloud", () => {
    expect(normalizeOpenNexoPublicBaseUrl("https://app.agentslabs.cloud")).toBe(
      "https://chat.agentslabs.cloud",
    );
  });
});

describe("buildOpenNexoSendTemplateBody", () => {
  it("monta payload sendTemplate com parâmetros do body", () => {
    const body = buildOpenNexoSendTemplateBody({
      organizationId: "org-1",
      inboxId: "inbox-1",
      to: "+55 16 99999-0000",
      templateId: "tpl-uuid",
      bodyParameters: ["Maria", "R-100"],
    });
    expect(body.to).toBe("5516999990000");
    expect(body.data.templateId).toBe("tpl-uuid");
    expect(body.data.components[0].parameters).toHaveLength(2);
  });
});