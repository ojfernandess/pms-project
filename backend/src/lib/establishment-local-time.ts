/** Hora local do estabelecimento (IANA timezone) para jobs de check-out automático. */
export function localEstablishmentParts(timezone: string, at: Date = new Date()): {
  dateYmd: string;
  hour: number;
  minute: number;
  minutesOfDay: number;
} {
  const tz = timezone?.trim() || "America/Sao_Paulo";
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const parts = Object.fromEntries(fmt.formatToParts(at).map((p) => [p.type, p.value]));
  const hour = parseInt(parts.hour ?? "0", 10);
  const minute = parseInt(parts.minute ?? "0", 10);
  return {
    dateYmd: `${parts.year}-${parts.month}-${parts.day}`,
    hour,
    minute,
    minutesOfDay: hour * 60 + minute,
  };
}

/** Converte coluna TIME do Postgres (Date em UTC 1970) para minutos desde meia-noite. */
export function timeColumnToMinutes(value: Date | null | undefined): number | null {
  if (!value) return null;
  const h = value.getUTCHours();
  const m = value.getUTCMinutes();
  return h * 60 + m;
}

export function dateOnlyToYmd(value: Date): string {
  return value.toISOString().slice(0, 10);
}