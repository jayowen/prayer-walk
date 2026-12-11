import { describe, it, expect, vi } from "vitest";
import {
  regionForRoute,
  splitRouteSegments,
  MIN_REGION_DELTA,
} from "../map-region";
import { applyLocationBatch } from "../location/apply-locations";

const CAMPUS = { latitude: 39.3187, longitude: -94.6819 };

describe("regionForRoute", () => {
  it("falls back to the given coordinate when there are no points", () => {
    expect(regionForRoute([], CAMPUS)).toEqual({
      ...CAMPUS,
      latitudeDelta: MIN_REGION_DELTA,
      longitudeDelta: MIN_REGION_DELTA,
    });
  });

  it("ignores non-finite points", () => {
    const r = regionForRoute([{ lat: Number.NaN, lng: 1 }], CAMPUS);
    expect(r.latitude).toBe(CAMPUS.latitude);
  });

  it("centers on the route with padding and a minimum span", () => {
    const r = regionForRoute(
      [
        { lat: 39.3, lng: -94.7 },
        { lat: 39.32, lng: -94.66 },
      ],
      CAMPUS,
    );
    expect(r.latitude).toBeCloseTo(39.31, 6);
    expect(r.longitude).toBeCloseTo(-94.68, 6);
    expect(r.latitudeDelta).toBeGreaterThan(0.02);
    expect(r.longitudeDelta).toBeGreaterThan(0.04);

    const single = regionForRoute([{ lat: 39.3, lng: -94.7 }], CAMPUS);
    expect(single.latitudeDelta).toBe(MIN_REGION_DELTA);
  });
});

describe("splitRouteSegments", () => {
  it("splits at break indexes", () => {
    const pts = [0, 1, 2, 3, 4].map((i) => ({ lat: i, lng: i }));
    const segs = splitRouteSegments(pts, [2, 2, 4]);
    expect(segs.map((s) => s.length)).toEqual([2, 2, 1]);
  });
});

describe("applyLocationBatch", () => {
  it("feeds fixes oldest first and skips invalid ones", () => {
    const addPoint = vi.fn();
    const n = applyLocationBatch(
      [
        { timestamp: 3, coords: { latitude: 3, longitude: 3, accuracy: 5 } },
        { timestamp: 1, coords: { latitude: 1, longitude: 1, accuracy: null } },
        { timestamp: 2, coords: { latitude: Number.NaN, longitude: 2 } },
      ],
      addPoint,
    );
    expect(n).toBe(2);
    expect(addPoint.mock.calls).toEqual([
      [1, 1, undefined, 1],
      [3, 3, 5, 3],
    ]);
  });

  it("tolerates an empty delivery", () => {
    const addPoint = vi.fn();
    expect(applyLocationBatch(undefined, addPoint)).toBe(0);
    expect(addPoint).not.toHaveBeenCalled();
  });
});
