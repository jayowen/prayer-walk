import { describe, expect, it } from "vitest";
import { REFRESH_MS, SnapshotCache } from "../lib/cache";
import { coarsenWalkTimes } from "../lib/community";

describe("SnapshotCache", () => {
  it("serves one snapshot per fixed window, then refreshes", async () => {
    const cache = new SnapshotCache(10);
    const t0 = Math.floor(Date.now() / REFRESH_MS) * REFRESH_MS + 1000;
    let n = 0;
    const load = async () => ++n;
    expect(await cache.get("k", load, t0)).toBe(1);
    expect(await cache.get("k", load, t0 + REFRESH_MS - 2000)).toBe(1);
    expect(await cache.get("k", load, t0 + REFRESH_MS)).toBe(2);
  });

  it("never evicts a live snapshot when full", async () => {
    const cache = new SnapshotCache(2);
    const t0 = Math.floor(Date.now() / REFRESH_MS) * REFRESH_MS + 1000;
    let n = 0;
    const load = async () => ++n;
    await cache.get("coverage", load, t0); // 1
    await cache.get("a", load, t0); // 2
    await cache.get("b", load, t0); // 3, served uncached
    await cache.get("c", load, t0); // 4, served uncached
    expect(await cache.get("coverage", load, t0 + 5)).toBe(1);
    expect(cache.size).toBe(2);
  });
});

describe("coarsenWalkTimes", () => {
  it("keeps only the local date and a 5-minute duration", () => {
    // 9:47 pm EDT on Oct 7 is already Oct 8 in UTC.
    const start = new Date("2026-10-08T01:47:13Z");
    const end = new Date("2026-10-08T02:29:00Z");
    expect(coarsenWalkTimes(start, end, "America/New_York")).toEqual({
      startedAt: "2026-10-07T12:00:00.000Z",
      endedAt: "2026-10-07T12:40:00.000Z",
    });
  });
});
