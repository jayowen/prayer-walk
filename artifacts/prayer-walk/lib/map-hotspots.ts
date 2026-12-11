// Zoomed-out view of the coverage map. A coverage hex is about 350 m across,
// so once the map shows more than a neighborhood the hexes shrink to a few
// pixels and walks seem to vanish. Past HOTSPOT_MIN_LNG_DELTA the map groups
// cells into hotspots instead: one circle per screen-sized bin, placed at the
// weighted middle of its cells, sized and shaded by how much prayer it holds.
//
// Bins snap to a fixed Web Mercator tile grid for the current zoom, so panning
// does not reshuffle them; only zooming changes the grouping.
//
// Pure functions, no react-native-maps import, so this is unit tested.

import { h3ToCenter } from "./h3";

export interface HotspotRegion {
  latitude: number;
  longitude: number;
  latitudeDelta: number;
  longitudeDelta: number;
}

export interface CoverageCell {
  h3Index: string;
  walkCount: number;
}

export interface Hotspot {
  id: string;
  center: { latitude: number; longitude: number };
  /** Radius of the faint outer glow, in meters. */
  radius: number;
  /** Radius of the solid core, in meters. */
  coreRadius: number;
  /** 0..1, log-scaled against the strongest hotspot on screen. */
  intensity: number;
  /** Sum of walkCount across the bin's cells. */
  weight: number;
  cellCount: number;
}

/**
 * Map width, in degrees of longitude, past which hexes give way to hotspots.
 * At 0.15 a hex is about 9 pt wide on a 390 pt phone screen at about 30 degrees latitude.
 */
export const HOTSPOT_MIN_LNG_DELTA = 0.15;

/** Target bin size on screen, in points. */
const BIN_POINTS = 32;
/** Most hotspots drawn per layer. */
export const MAX_HOTSPOTS = 150;
/** Same padding as the hex layer: keep bins just offscreen drawn while panning. */
const CULL_PAD_FACTOR = 0.75;
const EARTH_CIRCUMFERENCE_M = 40075016.686;
const MAX_ZOOM = 20;

export function shouldUseHotspots(region: HotspotRegion): boolean {
  return region.longitudeDelta > HOTSPOT_MIN_LNG_DELTA;
}

/**
 * Tile zoom level whose tiles are about BIN_POINTS wide on screen.
 * A tile at zoom z spans 360 / 2^z degrees of longitude.
 */
export function hotspotZoom(
  longitudeDelta: number,
  screenWidth: number,
): number {
  const delta = Math.max(1e-6, Math.min(360, longitudeDelta));
  const z = Math.round(Math.log2((360 * screenWidth) / (BIN_POINTS * delta)));
  return Math.max(0, Math.min(MAX_ZOOM, z));
}

function mercatorY(lat: number): number {
  const clamped = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const rad = (clamped * Math.PI) / 180;
  return (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2;
}

function inPaddedRegion(
  lat: number,
  lng: number,
  region: HotspotRegion,
): boolean {
  const padLat = region.latitudeDelta * CULL_PAD_FACTOR;
  const padLng = region.longitudeDelta * CULL_PAD_FACTOR;
  if (Math.abs(lat - region.latitude) > padLat) return false;
  // Longitude wraps at the antimeridian.
  let dLng = Math.abs(lng - region.longitude) % 360;
  if (dLng > 180) dLng = 360 - dLng;
  return dLng <= padLng;
}

/** Groups coverage cells into hotspots for the given region. */
export function buildHotspots(
  cells: readonly CoverageCell[] | undefined,
  region: HotspotRegion,
  screenWidth: number,
): Hotspot[] {
  if (!cells || cells.length === 0) return [];
  const z = hotspotZoom(region.longitudeDelta, screenWidth);
  const tiles = 2 ** z;

  const bins = new Map<
    string,
    { w: number; n: number; lat: number; lng: number }
  >();

  for (const c of cells) {
    const center = h3ToCenter(c.h3Index);
    if (!center) continue;
    const { latitude: lat, longitude: lng } = center;
    if (!inPaddedRegion(lat, lng, region)) continue;
    const w = Math.max(1, c.walkCount);
    const tx = Math.floor(((lng + 180) / 360) * tiles);
    const ty = Math.floor(mercatorY(lat) * tiles);
    const key = `${z}_${tx}_${ty}`;
    const bin = bins.get(key);
    if (bin) {
      bin.w += w;
      bin.n += 1;
      bin.lat += lat * w;
      bin.lng += lng * w;
    } else {
      bins.set(key, { w, n: 1, lat: lat * w, lng: lng * w });
    }
  }
  if (bins.size === 0) return [];

  let maxW = 1;
  for (const b of bins.values()) if (b.w > maxW) maxW = b.w;
  const logMax = Math.log10(maxW + 1);

  const out: Hotspot[] = [];
  for (const [key, b] of bins) {
    const latitude = b.lat / b.w;
    const longitude = b.lng / b.w;
    const intensity = logMax > 0 ? Math.log10(b.w + 1) / logMax : 1;
    const tileMeters =
      (EARTH_CIRCUMFERENCE_M * Math.cos((latitude * Math.PI) / 180)) / tiles;
    // Small hotspots still read as a dot; the strongest nearly fill the bin.
    const radius = tileMeters * (0.28 + 0.24 * intensity);
    out.push({
      id: `hs_${key}`,
      center: { latitude, longitude },
      radius,
      coreRadius: radius * 0.5,
      intensity,
      weight: b.w,
      cellCount: b.n,
    });
  }

  return out.sort((a, b) => b.weight - a.weight).slice(0, MAX_HOTSPOTS);
}

/**
 * Circle outline as polygon points. Hotspots draw as Polygons, not
 * react-native-maps Circles: on iOS with the New Architecture, AIRMapCircle
 * through the legacy interop layer crashes the map (nil subview insert).
 */
export function circleCoordinates(
  center: { latitude: number; longitude: number },
  radiusMeters: number,
  sides = 28,
): { latitude: number; longitude: number }[] {
  const metersPerDegLat = 111320;
  const metersPerDegLng = Math.max(
    1,
    111320 * Math.cos((center.latitude * Math.PI) / 180),
  );
  const pts: { latitude: number; longitude: number }[] = [];
  for (let i = 0; i < sides; i++) {
    const a = (2 * Math.PI * i) / sides;
    pts.push({
      latitude: center.latitude + (Math.sin(a) * radiusMeters) / metersPerDegLat,
      longitude: center.longitude + (Math.cos(a) * radiusMeters) / metersPerDegLng,
    });
  }
  return pts;
}
