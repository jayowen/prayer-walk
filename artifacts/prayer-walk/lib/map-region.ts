// Map region helpers that don't depend on react-native-maps, so they can be
// unit tested.

export interface MapRegion {
  latitude: number;
  longitude: number;
  latitudeDelta: number;
  longitudeDelta: number;
}

/** Smallest span shown, so a short walk isn't zoomed in to a single block. */
export const MIN_REGION_DELTA = 0.004;
/** Padding around the route, as a fraction of its span. */
const REGION_PADDING = 0.25;

/**
 * Initial region that frames a route. Falls back to `fallback` (e.g. the
 * member's campus) when there are no valid points, so the map never opens on
 * the default 0,0 coordinate in the ocean.
 */
export function regionForRoute(
  points: readonly { lat: number; lng: number }[],
  fallback: { latitude: number; longitude: number },
  minDelta = MIN_REGION_DELTA,
): MapRegion {
  const valid = points.filter(
    (p) => Number.isFinite(p.lat) && Number.isFinite(p.lng),
  );
  if (valid.length === 0) {
    return { ...fallback, latitudeDelta: minDelta, longitudeDelta: minDelta };
  }
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (const p of valid) {
    minLat = Math.min(minLat, p.lat);
    maxLat = Math.max(maxLat, p.lat);
    minLng = Math.min(minLng, p.lng);
    maxLng = Math.max(maxLng, p.lng);
  }
  return {
    latitude: (minLat + maxLat) / 2,
    longitude: (minLng + maxLng) / 2,
    latitudeDelta: Math.max(
      minDelta,
      (maxLat - minLat) * (1 + REGION_PADDING * 2),
    ),
    longitudeDelta: Math.max(
      minDelta,
      (maxLng - minLng) * (1 + REGION_PADDING * 2),
    ),
  };
}

/** Builds polyline segments from route points, splitting at segment breaks. */
export function splitRouteSegments(
  points: readonly { lat: number; lng: number }[],
  segmentBreaks: readonly number[],
): { latitude: number; longitude: number }[][] {
  const breaks = new Set(segmentBreaks);
  const res: { latitude: number; longitude: number }[][] = [];
  let current: { latitude: number; longitude: number }[] = [];
  for (let i = 0; i < points.length; i++) {
    if (breaks.has(i)) {
      if (current.length > 0) res.push(current);
      current = [];
    }
    current.push({ latitude: points[i].lat, longitude: points[i].lng });
  }
  if (current.length > 0) res.push(current);
  return res;
}
