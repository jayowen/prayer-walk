import { describe, expect, it } from "vitest";
import { latLngToH3 } from "@workspace/hexgrid";
import {
  MAX_ROUTE_POINTS,
  PUBLIC_TRIM_METERS,
  distanceExceedsRoute,
  haversineMeters,
  parseRoute,
  publicCells,
  routeCells,
  routeMiles,
  type RoutePoint,
} from "../lib/route";

/** A straight walk heading north-east from (lat, lng), one point per `step` m. */
function line(
  lat: number,
  lng: number,
  meters: number,
  step = 20,
): RoutePoint[] {
  const pts: RoutePoint[] = [];
  const dLat = step / 111_320 / Math.SQRT2;
  const dLng = step / (111_320 * Math.cos((lat * Math.PI) / 180)) / Math.SQRT2;
  for (let i = 0; i <= meters / step; i++) {
    pts.push({ lat: lat + i * dLat, lng: lng + i * dLng });
  }
  return pts;
}

// Any city-scale latitude works; these tests check geometry, not places.
const START = { lat: 39.0997, lng: -94.5786 };

describe("parseRoute", () => {
  it("accepts the app's route shape and ignores extra fields", () => {
    const r = parseRoute(
      JSON.stringify([
        { lat: 39.1, lng: -94.6, timestamp: 1, accuracy: 5 },
        { lat: 39.101, lng: -94.601 },
      ]),
    );
    expect(r).toEqual({
      points: [
        { lat: 39.1, lng: -94.6 },
        { lat: 39.101, lng: -94.601 },
      ],
    });
  });

  it("accepts an empty route (walk ended before the first fix)", () => {
    expect(parseRoute("[]")).toEqual({ points: [] });
  });

  it.each([
    ["not json", "{"],
    ["an object", '{"lat":1,"lng":2}'],
    ["a string point", '["x"]'],
    ["a null point", "[null]"],
    ["a missing lng", '[{"lat":30}]'],
    ["a string lat", '[{"lat":"39","lng":-94}]'],
    ["lat out of range", '[{"lat":91,"lng":-94}]'],
    ["lng out of range", '[{"lat":30,"lng":-181}]'],
  ])("rejects %s", (_label, json) => {
    expect(parseRoute(json)).toHaveProperty("error");
  });

  it("allows the app's decimation edge case of 5001 points, not more", () => {
    const pts = Array.from({ length: MAX_ROUTE_POINTS }, () => START);
    expect(parseRoute(JSON.stringify(pts))).toHaveProperty("points");
    expect(parseRoute(JSON.stringify([...pts, START]))).toHaveProperty(
      "error",
    );
  });
});

describe("routeCells", () => {
  it("matches the app: one cell per point, deduped, in route order", () => {
    const pts = line(START.lat, START.lng, 2000);
    const expected: string[] = [];
    for (const p of pts) {
      const c = latLngToH3(p.lat, p.lng);
      if (!expected.includes(c)) expected.push(c);
    }
    expect(routeCells(pts)).toEqual(expected);
  });

  it("never bridges a gap: a jump adds only the cells at each end", () => {
    const a = line(START.lat, START.lng, 100);
    const b = line(START.lat - 0.12, START.lng + 0.1, 100); // ~16 km away, after a GPS jump
    const cells = routeCells([...a, ...b]);
    expect(cells).toEqual([...routeCells(a), ...routeCells(b)]);
  });
});

describe("distance check", () => {
  it("measures the route length", () => {
    expect(
      routeMiles(line(START.lat, START.lng, 1609.344)),
    ).toBeCloseTo(1, 1);
  });

  it("accepts a claim close to the route, rejects one far beyond it", () => {
    const pts = line(START.lat, START.lng, 1609.344);
    expect(distanceExceedsRoute(1, pts)).toBe(false);
    // Decimation can shorten the route; up to 2x + 0.1 mi is still fine.
    expect(distanceExceedsRoute(2, pts)).toBe(false);
    expect(distanceExceedsRoute(3, pts)).toBe(true);
    expect(distanceExceedsRoute(20, pts)).toBe(true);
  });

  it("lets a tiny or empty route claim only a tiny distance", () => {
    expect(distanceExceedsRoute(0, [])).toBe(false);
    expect(distanceExceedsRoute(0.05, [])).toBe(false);
    expect(distanceExceedsRoute(0.75, [])).toBe(true);
  });
});

describe("publicCells", () => {
  it("publishes nothing for a walk shorter than about 400 m", () => {
    expect(publicCells(line(START.lat, START.lng, 350))).toEqual([]);
    expect(publicCells([])).toEqual([]);
  });

  it("withholds every cell touched in the first and last 200 m", () => {
    const pts = line(START.lat, START.lng, 3000);
    const pub = publicCells(pts);
    const all = routeCells(pts);
    expect(pub.length).toBeGreaterThan(0);
    expect(pub.length).toBeLessThan(all.length);
    const startCell = latLngToH3(pts[0].lat, pts[0].lng);
    const endCell = latLngToH3(pts.at(-1)!.lat, pts.at(-1)!.lng);
    expect(pub).not.toContain(startCell);
    expect(pub).not.toContain(endCell);
    for (const p of pts) {
      const nearEnd =
        haversineMeters(pts[0], p) < PUBLIC_TRIM_METERS ||
        haversineMeters(pts.at(-1)!, p) < PUBLIC_TRIM_METERS;
      if (nearEnd) expect(pub).not.toContain(latLngToH3(p.lat, p.lng));
    }
    // Every published cell is one the walker really passed through.
    for (const c of pub) expect(all).toContain(c);
  });

  it("withholds the start cell even when a loop passes it mid-walk", () => {
    const out = line(START.lat, START.lng, 1500);
    const loop = [...out, ...[...out].reverse(), ...out];
    expect(publicCells(loop)).not.toContain(
      latLngToH3(START.lat, START.lng),
    );
  });

  it("publishes a walk anywhere in the world", () => {
    for (const [lat, lng] of [[33.75, -84.39], [-1.29, 36.82], [51.5, -0.12]]) {
      expect(publicCells(line(lat, lng, 3000)).length).toBeGreaterThan(0);
    }
  });

  it("publishes a walk far from the reference latitude", () => {
    expect(publicCells(line(41.88, -87.63, 3000)).length).toBeGreaterThan(0);
    expect(publicCells(line(-33.87, 151.21, 3000)).length).toBeGreaterThan(0);
  });
});
