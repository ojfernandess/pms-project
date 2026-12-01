/**
 * Cotação de estadia pública: soma diária × noites × quartos (mesma lógica do calculate_rate_price por noite).
 */
export type PublicStayQuote = {
  nights: number;
  roomCount: number;
  stayTotal: number;
  /** Total da estadia ÷ noites (média para exibição secundária — não é tarifa fixa por noite). */
  averagePerNight: number;
  minNightlyRatePerRoom: number;
  maxNightlyRatePerRoom: number;
  hasVariableNightlyRates: boolean;
  nightlyRatesPerRoom: number[];
};

export function buildStayQuoteFromNightlyRates(
  nightlyRatesPerRoom: number[],
  roomCount: number,
): PublicStayQuote | null {
  if (!nightlyRatesPerRoom.length || roomCount < 1) return null;
  const totalPerRoom = nightlyRatesPerRoom.reduce((sum, n) => sum + n, 0);
  const nights = nightlyRatesPerRoom.length;
  const stayTotal = totalPerRoom * roomCount;
  const min = Math.min(...nightlyRatesPerRoom);
  const max = Math.max(...nightlyRatesPerRoom);
  return {
    nights,
    roomCount,
    stayTotal,
    averagePerNight: nights > 0 ? stayTotal / nights : 0,
    minNightlyRatePerRoom: min,
    maxNightlyRatePerRoom: max,
    hasVariableNightlyRates: min !== max,
    nightlyRatesPerRoom: [...nightlyRatesPerRoom],
  };
}

export function formatBRL(value: number): string {
  return value.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}