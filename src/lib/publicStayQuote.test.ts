import { describe, expect, it } from "vitest";
import { buildStayQuoteFromNightlyRates } from "./publicStayQuote";

describe("buildStayQuoteFromNightlyRates", () => {
  it("soma diárias variáveis e calcula média por noite", () => {
    const q = buildStayQuoteFromNightlyRates([290, 290, 560], 1);
    expect(q?.stayTotal).toBe(1140);
    expect(q?.averagePerNight).toBe(380);
    expect(q?.hasVariableNightlyRates).toBe(true);
    expect(q?.minNightlyRatePerRoom).toBe(290);
    expect(q?.maxNightlyRatePerRoom).toBe(560);
  });

  it("multiplica pelo número de quartos", () => {
    const q = buildStayQuoteFromNightlyRates([100, 100], 2);
    expect(q?.stayTotal).toBe(400);
  });
});