import { describe, it, expect } from "vitest";
import { latLngToH3 } from "../h3";
import {
  buildHotspots,
  hotspotZoom,
  shouldUseHotspots,
  HOTSPOT_MIN_LNG_DELTA,
  MAX_HOTSPOTS,
} from "../map-hotspots";

const BASE = { latitude: 39.3322, longitude: -94.6557 };
const city = { ...BASE, latitudeDelta: 0.5, longitudeDelta: 0.5 };

describe("shouldUseHotspots", () => {
  it("keeps hexes at neighborhood zoom and switches when zoomed out", () => {
    expect(shouldUseHotspots({ ...BASE, latitudeDelta: 0.01, longitudeDelta: 0.01 })).toBe(false);
    expect(shouldUseHotspots({ ...city, longitudeDelta: HOTSPOT_MIN_LNG_DELTA + 0.01 })).toBe(true);
  });
});

describe("hotspotZoom", () => {
  it("zooms out as the map widens and stays in range", () => {
    expect(hotspotZoom(0.5, 390)).toBeGreaterThan(hotspotZoom(5, 390));
    expect(hotspotZoom(360, 390)).toBeGreaterThanOrEqual(0);
    expect(hotspotZoom(1e-9, 390)).toBeLessThanOrEqual(20);
  });
});

describe("buildHotspots", () => {
  it("returns nothing for no cells", () => {
    expect(buildHotspots(undefined, city, 390)).toEqual([]);
    expect(buildHotspots([], city, 390)).toEqual([]);
  });

  it("groups neighboring cells into one hotspot and sums walks", () => {
    const a = latLngToH3(39.332, -94.655);
    const b = latLngToH3(39.335, -94.652);
    expect(a).not.toBe(b);
    const hs = buildHotspots(
      [
        { h3Index: a, walkCount: 2 },
        { h3Index: b, walkCount: 3 },
      ],
      { ...BASE, latitudeDelta: 20, longitudeDelta: 20 },
      390,
    );
    expect(hs).toHaveLength(1);
    expect(hs[0].weight).toBe(5);
    expect(hs[0].cellCount).toBe(2);
    expect(hs[0].intensity).toBe(1);
    expect(hs[0].coreRadius).toBeLessThan(hs[0].radius);
  });

  it("keeps far-apart walks as separate hotspots, strongest first", () => {
    const town = latLngToH3(39.33, -94.65);
    const farAway = latLngToH3(39.29, -94.39);
    const hs = buildHotspots(
      [
        { h3Index: town, walkCount: 1 },
        { h3Index: farAway, walkCount: 9 },
      ],
      { latitude: 39.31, longitude: -94.52, latitudeDelta: 0.5, longitudeDelta: 0.5 },
      390,
    );
    expect(hs).toHaveLength(2);
    expect(hs[0].weight).toBe(9);
    expect(hs[1].intensity).toBeLessThan(1);
  });

  it("drops cells far outside the view and ignores bad ids", () => {
    const london = latLngToH3(51.5, -0.12);
    const hs = buildHotspots(
      [
        { h3Index: london, walkCount: 1 },
        { h3Index: "nope", walkCount: 1 },
      ],
      city,
      390,
    );
    expect(hs).toEqual([]);
  });

  it("caps the number of hotspots", () => {
    const cells = [];
    for (let i = 0; i < 60; i++)
      for (let j = 0; j < 60; j++)
        cells.push({ h3Index: latLngToH3(15 + i * 0.5, -95 + j * 0.5), walkCount: 1 });
    const hs = buildHotspots(cells, { latitude: 30, longitude: -80, latitudeDelta: 40, longitudeDelta: 40 }, 390);
    expect(hs.length).toBeLessThanOrEqual(MAX_HOTSPOTS);
    expect(hs.length).toBeGreaterThan(100);
  });
});
