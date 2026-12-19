/** Erro retornado pelo cliente Nest-compatible ({ message }) ou PostgREST. */
export function supabaseRpcErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && "message" in error) {
    const message = (error as { message: unknown }).message;
    if (typeof message === "string" && message.length > 0) return message;
  }
  return "Erro ao chamar o servidor";
}

export function parseJsonValue(raw: unknown): unknown {
  if (typeof raw !== "string") return raw;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return raw;
  }
}

export function normalizeJsonbArray<T>(data: unknown): T[] {
  const parsed = parseJsonValue(data);
  if (Array.isArray(parsed)) return parsed as T[];
  return [];
}