import { latLngToH3 } from "@workspace/hexgrid";

// Server-side route checks and cell computation for POST /walks.
//
// The client used to send its own h3Cells and the server stored them as-is,
// so anyone could paint any cell on the public map. Now the server parses
// routeJson, recomputes the cells with the same grid the app uses
// (@workspace/hexgrid), and ignores the client's list.
//
// How the app builds the payload (artifacts/prayer-walk/lib/state/walk-store.ts
// addPoint/buildPayload): every accepted GPS fix is appended to routePoints and
// adds exactly the cell that fix lands in (no line filling, no neighbors). A
// confirmed GPS jump appends the anchor and the new fix, both with their cells.
// routeJson is JSON.stringify(routePoints), decimated to <= MAX_ROUTE_POINTS.
// So "one cell per route point, deduped" reproduces the client's cells exactly
// for any walk that was not decimated (under ~5000 points, which is 25+ miles
// at the app's 8 m minimum step). Decimated walks may lose an occasional cell
// whose only fix was dropped; that is the accepted cost of trusting only the
// route.
//
// Segment breaks (pause/resume, confirmed jumps) are not in routeJson. Cells
// are computed per point, never along the line between two points, so a gap
// is never bridged.

/**
 * The app caps routes at 5000 points, but its decimation keeps the last point
 * in addition to every step-th one, which can produce 5001. Allow that one.
 */
export const MAX_ROUTE_POINTS = 5001;

/** Distance from either end of the route that never reaches the public map. */
export const PUBLIC_TRIM_METERS = 200;

/**
 * Claimed distance may exceed the route's own length by this factor plus
 * ROUTE_DISTANCE_SLACK_MILES before the walk is rejected. The app credits only
 * accepted steps and never credits a gap, so its distance is normally at or
 * below the route length. Decimation of a very long walk can shorten the
 * route somewhat, so the bound is loose: it catches "50 miles" claimed for a
 * route that goes nowhere, not GPS rounding.
 */
export const ROUTE_DISTANCE_FACTOR = 2;
export const ROUTE_DISTANCE_SLACK_MILES = 0.1;

const METERS_PER_MILE = 1609.344;
const EARTH_RADIUS_M = 6371008.8;

export type RoutePoint = { lat: number; lng: number };

/** Great-circle distance in meters. */
export function haversineMeters(a: RoutePoint, b: RoutePoint): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Parses routeJson into points. Accepts an empty array (a walk ended before
 * the first GPS fix). Extra fields (timestamp, accuracy) are ignored.
 */
export function parseRoute(
  routeJson: string,
): { points: RoutePoint[] } | { error: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(routeJson);
  } catch {
    return { error: "routeJson must be valid JSON" };
  }
  if (!Array.isArray(raw)) {
    return { error: "routeJson must be an array of points" };
  }
  if (raw.length > MAX_ROUTE_POINTS) {
    return { error: `routeJson must have at most ${MAX_ROUTE_POINTS} points` };
  }
  const points: RoutePoint[] = [];
  for (const p of raw) {
    const lat = (p as { lat?: unknown } | null)?.lat;
    const lng = (p as { lng?: unknown } | null)?.lng;
    if (
      typeof lat !== "number" ||
      typeof lng !== "number" ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      return { error: "routeJson points must have a valid lat and lng" };
    }
    points.push({ lat, lng });
  }
  return { points };
}

/** Sum of point-to-point distances, in miles. */
export function routeMiles(points: RoutePoint[]): number {
  let m = 0;
  for (let i = 1; i < points.length; i++) {
    m += haversineMeters(points[i - 1], points[i]);
  }
  return m / METERS_PER_MILE;
}

/** True when the claimed distance is far beyond what the route shows. */
export function distanceExceedsRoute(
  claimedMiles: number,
  points: RoutePoint[],
): boolean {
  return (
    claimedMiles >
    routeMiles(points) * ROUTE_DISTANCE_FACTOR + ROUTE_DISTANCE_SLACK_MILES
  );
}

/** Distinct cells in route order, one per point (what the app computes). */
export function routeCells(points: RoutePoint[]): string[] {
  const cells = new Set<string>();
  for (const p of points) cells.add(latLngToH3(p.lat, p.lng));
  return Array.from(cells);
}

// ---------------------------------------------------------------------------
// Public cells
// ---------------------------------------------------------------------------

/**
 * Cells this walk may add to the public map, in route order, before the
 * per-device daily cap.
 *
 * The first and last PUBLIC_TRIM_METERS of a walk usually sit on the walker's
 * home or car, so any cell touched there is withheld from the public map (it
 * stays in the walker's personal cells). A point counts as "near an end" when
 * it is within PUBLIC_TRIM_METERS of the start or end either along the route
 * or in a straight line, so a loop that passes the front door mid-walk does
 * not publish it either. A walk shorter than about 400 m publishes nothing.
 */
export function publicCells(points: RoutePoint[]): string[] {
  const n = points.length;
  if (n === 0) return [];
  const fromStart = new Array<number>(n).fill(0);
  for (let i = 1; i < n; i++) {
    fromStart[i] = fromStart[i - 1] + haversineMeters(points[i - 1], points[i]);
  }
  const total = fromStart[n - 1];
  const first = points[0];
  const last = points[n - 1];
  const withheld = new Set<string>();
  const candidates: string[] = [];
  for (let i = 0; i < n; i++) {
    const p = points[i];
    const cell = latLngToH3(p.lat, p.lng);
    const nearEnd =
      fromStart[i] < PUBLIC_TRIM_METERS ||
      total - fromStart[i] < PUBLIC_TRIM_METERS ||
      haversineMeters(first, p) < PUBLIC_TRIM_METERS ||
      haversineMeters(last, p) < PUBLIC_TRIM_METERS;
    if (nearEnd) withheld.add(cell);
    else candidates.push(cell);
  }
  const out = new Set<string>();
  for (const c of candidates) if (!withheld.has(c)) out.add(c);
  return Array.from(out);
}
