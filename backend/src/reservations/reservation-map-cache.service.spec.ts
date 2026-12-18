import { ReservationMapCacheService } from "./reservation-map-cache.service";

describe("ReservationMapCacheService", () => {
  const redisStore = new Map<string, string>();

  const redis = {
    client: {
      get: jest.fn(async (key: string) => redisStore.get(key) ?? null),
      set: jest.fn(async (key: string, value: string) => {
        redisStore.set(key, value);
        return "OK";
      }),
      incr: jest.fn(async (key: string) => {
        const n = Number(redisStore.get(key) ?? "0") + 1;
        redisStore.set(key, String(n));
        return n;
      }),
      expire: jest.fn(async () => 1),
    },
  };

  const prisma = {
    reservations: { findUnique: jest.fn() },
  };

  beforeEach(() => {
    redisStore.clear();
    jest.clearAllMocks();
    process.env.PMS_MAP_RESERVATION_CACHE_ENABLED = "true";
  });

  it("returns cached page after set", async () => {
    const service = new ReservationMapCacheService(redis as any, prisma as any);
    const args = {
      p_establishment_id: "est-1",
      p_range_start: "2026-01-01",
      p_range_end: "2026-01-31",
      p_limit: 2000,
      p_offset: 0,
    };
    await service.setPage(args, [{ id: "r1" }]);
    const hit = await service.getPage(args);
    expect(hit.hit).toBe(true);
    expect(hit.data).toEqual([{ id: "r1" }]);
  });

  it("misses after establishment version bump", async () => {
    const service = new ReservationMapCacheService(redis as any, prisma as any);
    const args = {
      p_establishment_id: "est-2",
      p_range_start: "2026-02-01",
      p_range_end: "2026-02-28",
    };
    await service.setPage(args, [{ id: "a" }]);
    await service.invalidateEstablishment("est-2");
    const hit = await service.getPage(args);
    expect(hit.hit).toBe(false);
  });
});