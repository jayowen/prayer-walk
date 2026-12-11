// End-to-end checks of POST /walks against a real Postgres database.
// Skipped unless TEST_DATABASE_URL is set (migrated + seeded), e.g.
//   TEST_DATABASE_URL=postgres://localhost/prayerwalk_dev pnpm test
import type { Server } from "node:http";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const DB_URL = process.env.TEST_DATABASE_URL;

describe.skipIf(!DB_URL)("POST /walks with Postgres", () => {
  let server: Server;
  let base = "";
  let query: (text: string, params?: unknown[]) => Promise<{ rows: any[] }>;
  let closePool: () => Promise<void>;
  const devices: string[] = [];

  beforeAll(async () => {
    process.env.DATABASE_URL = DB_URL;
    process.env.LOG_LEVEL = "silent";
    const { default: app } = await import("../app");
    const { pool } = await import("@workspace/db");
    query = (text, params) => pool.query(text, params as unknown[]);
    closePool = () => pool.end();
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => resolve());
    });
    const addr = server.address();
    base = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}/api`;
  });

  afterAll(async () => {
    for (const d of devices) {
      await fetch(`${base}/users/me`, { method: "DELETE", headers: auth(d) });
    }
    await new Promise((r) => server?.close(r));
    await closePool?.();
  });

  function newDevice() {
    const id = `test-${randomUUID()}`;
    devices.push(id);
    return id;
  }
  const auth = (d: string) => ({
    Authorization: `Bearer ${d}`,
    "Content-Type": "application/json",
  });

  /** Straight walk from (lat, lng) heading east, a point every 20 m. */
  function route(lat: number, lng: number, meters: number) {
    const dLng = 20 / (111_320 * Math.cos((lat * Math.PI) / 180));
    return Array.from({ length: Math.floor(meters / 20) + 1 }, (_, i) => ({
      lat,
      lng: lng + i * dLng,
      timestamp: Date.now(),
    }));
  }

  async function postWalk(
    device: string,
    pts: unknown[],
    miles: number,
    extra = {},
  ) {
    const res = await fetch(`${base}/walks`, {
      method: "POST",
      headers: auth(device),
      body: JSON.stringify({
        clientWalkId: randomUUID(),
        routeJson: JSON.stringify(pts),
        h3Cells: ["h2_1_1", "h2_999_999"],
        distanceMiles: miles,
        startedAt: new Date(Date.now() - 3_600_000).toISOString(),
        endedAt: new Date().toISOString(),
        ...extra,
      }),
    });
    return { status: res.status, body: (await res.json()) as any };
  }

  async function cellRows(device: string) {
    const { rows } = await query(
      "select h3_index, is_public from walk_cells where user_id = $1",
      [device],
    );
    return rows as { h3_index: string; is_public: boolean }[];
  }

  it("GET /users/me does not create a row; the first walk does", async () => {
    const d = newDevice();
    const me = await fetch(`${base}/users/me`, { headers: auth(d) });
    expect(me.status).toBe(200);
    expect(((await me.json()) as any).campusId).toBeNull();
    expect(
      (await query("select 1 from users where id = $1", [d])).rows,
    ).toHaveLength(0);
    const { status } = await postWalk(d, route(39.0997, -94.5786, 300), 0.18);
    expect(status).toBe(201);
    expect(
      (await query("select 1 from users where id = $1", [d])).rows,
    ).toHaveLength(1);
  });

  it("stores server-computed cells, ignores client cells, trims the ends", async () => {
    const d = newDevice();
    const pts = route(39.0997, -94.5786, 3000);
    const { status, body } = await postWalk(d, pts, 1.86);
    expect(status).toBe(201);
    const rows = await cellRows(d);
    expect(body.cellCount).toBe(rows.length);
    const ids = rows.map((r) => r.h3_index);
    expect(ids).not.toContain("h2_999_999");
    const pub = rows.filter((r) => r.is_public);
    expect(pub.length).toBeGreaterThan(0);
    expect(pub.length).toBeLessThan(rows.length);
    const { latLngToH3 } = await import("@workspace/hexgrid");
    const start = latLngToH3(pts[0].lat, pts[0].lng);
    expect(rows.find((r) => r.h3_index === start)?.is_public).toBe(false);
  });

  it("rejects a distance far beyond the route", async () => {
    const d = newDevice();
    const { status, body } = await postWalk(
      d,
      route(39.0997, -94.5786, 300),
      20,
    );
    expect(status).toBe(400);
    expect(body.message).toMatch(/distanceMiles/);
  });

  it("publishes a walk far from any campus", async () => {
    const d = newDevice();
    const { status } = await postWalk(d, route(33.75, -84.39, 3000), 1.86);
    expect(status).toBe(201);
    const rows = await cellRows(d);
    expect(rows.length).toBeGreaterThan(5);
    expect(rows.some((r) => r.is_public)).toBe(true);
  });

  it("caps public cells per device per day at 300", async () => {
    const d = newDevice();
    // Three ~25 mile walks on different streets: ~150 public cells each.
    for (const lat of [39.0, 39.1, 39.2]) {
      const { status } = await postWalk(d, route(lat, -95.0, 40_000), 24.8);
      expect(status).toBe(201);
    }
    const rows = await cellRows(d);
    expect(rows.length).toBeGreaterThan(300);
    expect(rows.filter((r) => r.is_public).length).toBe(300);
  });

  it("caps walks per device per day at 30 (429, so the app retries later)", async () => {
    const d = newDevice();
    await postWalk(d, route(39.0997, -94.5786, 300), 0.18);
    await query(
      `insert into walks (id, user_id, client_walk_id, route_json, distance_miles, started_at, ended_at)
       select gen_random_uuid()::text, $1, 'seed-' || g, '[]', 0, now(), now()
         from generate_series(1, 29) g`,
      [d],
    );
    const { status, body } = await postWalk(
      d,
      route(39.0997, -94.5786, 300),
      0.18,
    );
    expect(status).toBe(429);
    expect(body.message).toMatch(/Daily limit/);
  });

  it("account deletion removes only the public contribution", async () => {
    const before = (
      await query(
        "select coalesce(sum(walk_count),0)::int n from covered_cells",
      )
    ).rows[0].n;
    const d = newDevice();
    await postWalk(d, route(39.04, -94.61, 3000), 1.86);
    const mid = (
      await query(
        "select coalesce(sum(walk_count),0)::int n from covered_cells",
      )
    ).rows[0].n;
    expect(mid).toBeGreaterThan(before);
    const del = await fetch(`${base}/users/me`, {
      method: "DELETE",
      headers: auth(d),
    });
    expect(del.status).toBe(204);
    const after = (
      await query(
        "select coalesce(sum(walk_count),0)::int n from covered_cells",
      )
    ).rows[0].n;
    expect(after).toBe(before);
  });

  describe("GET /admin/stats", () => {
    const KEY = "test-admin-key";
    const stats = (key?: string) =>
      fetch(`${base}/admin/stats`, {
        headers: key ? { "X-Admin-Key": key } : {},
      });

    it("is a 404 when no key is configured", async () => {
      delete process.env.ADMIN_API_KEY;
      expect((await stats(KEY)).status).toBe(404);
    });

    it("rejects a missing or wrong key", async () => {
      process.env.ADMIN_API_KEY = KEY;
      expect((await stats()).status).toBe(401);
      expect((await stats("wrong")).status).toBe(401);
    });

    it("returns aggregates and no personal fields", async () => {
      process.env.ADMIN_API_KEY = KEY;
      const res = await stats(KEY);
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
      const text = await res.text();
      const body = JSON.parse(text);
      expect(typeof body.totalWalks).toBe("number");
      expect(Array.isArray(body.byCampus)).toBe(true);
      expect(Array.isArray(body.byWeek)).toBe(true);
      for (const banned of [
        "reflection",
        "route",
        "neighborhood",
        "email",
        "phone",
        "userId",
        "user_id",
      ]) {
        expect(text).not.toContain(banned);
      }
    });
  });
});
