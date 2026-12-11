// Pure glue between a location delivery (foreground watcher or the
// background task) and the walk store's addPoint. Kept free of native imports
// so it can be unit tested.

export interface LocationFix {
  timestamp: number;
  coords: {
    latitude: number;
    longitude: number;
    accuracy?: number | null;
  };
}

export type AddPoint = (
  lat: number,
  lng: number,
  accuracy?: number,
  timestamp?: number,
) => void;

/**
 * Feeds a batch of fixes to addPoint oldest first. iOS can deliver several
 * fixes at once after the screen locks, and Android hands locked-screen fixes
 * over in late batches; addPoint drops out-of-order fixes, so ordering here
 * keeps the newest fixes from being discarded.
 */
export function applyLocationBatch(
  locations: readonly LocationFix[] | null | undefined,
  addPoint: AddPoint,
): number {
  if (!locations || locations.length === 0) return 0;
  const valid = locations.filter(
    (loc) =>
      loc &&
      loc.coords &&
      Number.isFinite(loc.coords.latitude) &&
      Number.isFinite(loc.coords.longitude) &&
      Number.isFinite(loc.timestamp),
  );
  valid.sort((a, b) => a.timestamp - b.timestamp);
  for (const loc of valid) {
    addPoint(
      loc.coords.latitude,
      loc.coords.longitude,
      loc.coords.accuracy ?? undefined,
      loc.timestamp,
    );
  }
  return valid.length;
}
