import type { Response } from "express";

// In-memory cache for the public, non-personal community reads (coverage,
// coverage stats, active campaign, community feed). Per server instance; it
// never holds anything keyed by or derived from a device id. Personal
// responses must not go through here.
//
// Snapshot semantics: every entry expires at the next fixed REFRESH_MS
// wall-clock boundary (:00, :10, :20 ...), and a walk save never clears it.
// So within a window every reader sees the same snapshot, and comparing two
// reads moments apart can't isolate one walk's cells. (Comparing snapshots
// 10 minutes apart can, when only one walk was saved in between; the trimmed
// route ends in lib/route.ts limit what that reveals.)

export const REFRESH_MS = 10 * 60_000;

type Entry = { value: unknown; expiresAt: number };

function nextBoundary(now: number): number {
  return Math.floor(now / REFRESH_MS) * REFRESH_MS + REFRESH_MS;
}

export class SnapshotCache {
  private store = new Map<string, Entry>();
  private inflight = new Map<string, Promise<unknown>>();

  constructor(private readonly maxEntries: number) {}

  /** Returns the cached value for `key`, or runs `load` once and caches it. */
  async get<T>(
    key: string,
    load: () => Promise<T>,
    now = Date.now(),
  ): Promise<T> {
    const hit = this.store.get(key);
    if (hit && hit.expiresAt > now) return hit.value as T;
    // Coalesce concurrent misses so a cold cache doesn't fan out to the DB.
    const running = this.inflight.get(key);
    if (running) return running as Promise<T>;
    const p = load()
      .then((value) => {
        this.put(key, value, now);
        return value;
      })
      .finally(() => this.inflight.delete(key));
    this.inflight.set(key, p);
    return p;
  }

  private put(key: string, value: unknown, now: number) {
    if (!this.store.has(key) && this.store.size >= this.maxEntries) {
      for (const [k, e] of this.store)
        if (e.expiresAt <= now) this.store.delete(k);
    }
    // Still full: serve this value uncached rather than evicting live
    // snapshots (evicting would let a caller force a fresh read).
    if (!this.store.has(key) && this.store.size >= this.maxEntries) return;
    this.store.set(key, { value, expiresAt: nextBoundary(now) });
  }

  get size() {
    return this.store.size;
  }
}

/**
 * Coverage, coverage stats, campaign, feed total, campus ids. Keys carry only
 * validated campus ids, so this stays small.
 */
export const communityCache = new SnapshotCache(200);

/**
 * Community feed pages (page x limit). Separate so paging through the feed
 * can never crowd out the coverage snapshots.
 */
export const feedCache = new SnapshotCache(500);

/** Shorthand for the community cache. */
export function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  return communityCache.get(key, load);
}

/** Lets clients and shared caches reuse a community response briefly. */
export function setPublicCache(res: Response): void {
  res.set("Cache-Control", "public, max-age=60");
}
