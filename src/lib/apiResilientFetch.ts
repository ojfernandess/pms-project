/** Atrasa 502/503 do proxy e falhas transitórias de rede (evita mapa/lista vazios por um POST único). */
const RETRYABLE_STATUS = new Set([502, 503, 504]);
const DEFAULT_RETRIES = 2;
const BASE_DELAY_MS = 400;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableNetworkError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const msg = error.message.toLowerCase();
  return (
    error.name === "TypeError" ||
    msg.includes("failed to fetch") ||
    msg.includes("network") ||
    msg.includes("load failed")
  );
}

export type ResilientFetchOptions = {
  retries?: number;
  /** Aborta tentativas extras se o sinal já foi cancelado. */
  signal?: AbortSignal;
};

/**
 * fetch com backoff leve para 502/503/504 e erros de rede.
 * CORS no browser costuma aparecer quando o gateway responde 502 sem headers — retry ajuda em pico/cold start.
 */
export async function resilientFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
  options?: ResilientFetchOptions,
): Promise<Response> {
  const retries = options?.retries ?? DEFAULT_RETRIES;
  const outerSignal = options?.signal ?? init?.signal;

  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (outerSignal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    try {
      const response = await fetch(input, init);
      if (RETRYABLE_STATUS.has(response.status) && attempt < retries) {
        await sleep(BASE_DELAY_MS * (attempt + 1));
        continue;
      }
      return response;
    } catch (error) {
      lastError = error;
      if (attempt < retries && isRetryableNetworkError(error)) {
        await sleep(BASE_DELAY_MS * (attempt + 1));
        continue;
      }
      throw error;
    }
  }

  throw lastError instanceof Error ? lastError : new Error("Falha na requisição à API");
}