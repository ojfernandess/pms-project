import { Injectable, Logger } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { RedisService } from "../redis/redis.service";

const VER_PREFIX = "pms:reservation-map:ver:";
const DATA_PREFIX = "pms:reservation-map:data:";
const VER_TTL_SEC = 7 * 24 * 3600;

export type MapReservationCacheArgs = {
  p_establishment_id?: unknown;
  p_range_start?: unknown;
  p_range_end?: unknown;
  p_limit?: unknown;
  p_offset?: unknown;
};

@Injectable()
export class ReservationMapCacheService {
  private readonly logger = new Logger(ReservationMapCacheService.name);
  private hits = 0;
  private misses = 0;

  constructor(
    private readonly redis: RedisService,
    private readonly prisma: PrismaService,
  ) {}

  isEnabled(): boolean {
    return String(process.env.PMS_MAP_RESERVATION_CACHE_ENABLED ?? "true").toLowerCase() !== "false";
  }

  ttlSec(): number {
    const n = Number(process.env.PMS_MAP_RESERVATION_CACHE_TTL_SEC ?? 120);
    return Number.isFinite(n) && n > 0 ? Math.min(n, 600) : 120;
  }

  private verKey(establishmentId: string): string {
    return `${VER_PREFIX}${establishmentId}`;
  }

  private dataKey(
    establishmentId: string,
    version: string,
    start: string,
    end: string,
    limit: number,
    offset: number,
  ): string {
    return `${DATA_PREFIX}${establishmentId}:${version}:${start}:${end}:${limit}:${offset}`;
  }

  normalizeArgs(args: MapReservationCacheArgs): {
    establishmentId: string;
    start: string;
    end: string;
    limit: number;
    offset: number;
  } | null {
    const establishmentId = String(args.p_establishment_id ?? "").trim();
    const start = String(args.p_range_start ?? "").trim();
    const end = String(args.p_range_end ?? "").trim();
    if (!establishmentId || !start || !end) return null;
    const limit = Math.min(5000, Math.max(1, Number(args.p_limit ?? 2000) || 2000));
    const offset = Math.max(0, Number(args.p_offset ?? 0) || 0);
    return { establishmentId, start, end, limit, offset };
  }

  async getVersion(establishmentId: string): Promise<string> {
    const raw = await this.redis.client.get(this.verKey(establishmentId));
    return raw ?? "0";
  }

  async getPage(args: MapReservationCacheArgs): Promise<{ hit: boolean; data: unknown }> {
    if (!this.isEnabled()) return { hit: false, data: null };
    const normalized = this.normalizeArgs(args);
    if (!normalized) return { hit: false, data: null };

    const { establishmentId, start, end, limit, offset } = normalized;
    const version = await this.getVersion(establishmentId);
    const raw = await this.redis.client.get(
      this.dataKey(establishmentId, version, start, end, limit, offset),
    );
    if (!raw) {
      this.misses += 1;
      return { hit: false, data: null };
    }
    try {
      this.hits += 1;
      return { hit: true, data: JSON.parse(raw) as unknown };
    } catch {
      this.misses += 1;
      return { hit: false, data: null };
    }
  }

  async setPage(args: MapReservationCacheArgs, data: unknown): Promise<void> {
    if (!this.isEnabled()) return;
    const normalized = this.normalizeArgs(args);
    if (!normalized) return;

    const { establishmentId, start, end, limit, offset } = normalized;
    const version = await this.getVersion(establishmentId);
    const payload = JSON.stringify(data);
    if (payload.length > 4_500_000) {
      this.logger.debug(
        `Map cache skip (payload ${payload.length} bytes) est=${establishmentId} ${start}..${end}`,
      );
      return;
    }
    await this.redis.client.set(
      this.dataKey(establishmentId, version, start, end, limit, offset),
      payload,
      "EX",
      this.ttlSec(),
    );
  }

  async invalidateEstablishment(establishmentId: string): Promise<void> {
    if (!this.isEnabled() || !establishmentId) return;
    await this.redis.client.incr(this.verKey(establishmentId));
    await this.redis.client.expire(this.verKey(establishmentId), VER_TTL_SEC);
  }

  /** Tabelas cuja mutação altera o que o mapa exibe. */
  static readonly INVALIDATION_TABLES = new Set([
    "reservations",
    "payments",
    "reservation_service_fees",
    "web_checkin",
    "rooms",
  ]);

  async resolveEstablishmentId(
    table: string,
    row: Record<string, unknown>,
  ): Promise<string | null> {
    if (typeof row.establishment_id === "string" && row.establishment_id) {
      return row.establishment_id;
    }
    const reservationId =
      table === "reservations" && typeof row.id === "string"
        ? row.id
        : typeof row.reservation_id === "string"
          ? row.reservation_id
          : null;
    if (!reservationId) return null;
    const found = await this.prisma.reservations.findUnique({
      where: { id: reservationId },
      select: { establishment_id: true },
    });
    return found?.establishment_id ?? null;
  }

  async invalidateFromMutation(table: string, rows: Record<string, unknown>[]): Promise<void> {
    if (!this.isEnabled() || !ReservationMapCacheService.INVALIDATION_TABLES.has(table)) return;
    const establishmentIds = new Set<string>();
    for (const row of rows) {
      const estId = await this.resolveEstablishmentId(table, row);
      if (estId) establishmentIds.add(estId);
    }
    await Promise.all([...establishmentIds].map((id) => this.invalidateEstablishment(id)));
  }

  logStatsIfNeeded(): void {
    if (process.env.PMS_MAP_RESERVATION_CACHE_STATS !== "1") return;
    this.logger.log(`Map cache stats hits=${this.hits} misses=${this.misses}`);
  }
}