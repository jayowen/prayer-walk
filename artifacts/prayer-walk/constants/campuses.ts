// Map coordinates for each campus, from lib/church-config/church.json.
// Client-side only; used to pick a sensible starting point for the maps when
// device location is unavailable. Campuses without coordinates (online, or
// the server's "unassigned" placeholder) have no point to center on.
import { churchConfig } from '@workspace/church-config';

export type CampusCoordinate = {
  latitude: number;
  longitude: number;
};

/** Where the maps start when there is no location or campus to use. */
export const DEFAULT_MAP_CENTER: CampusCoordinate = {
  latitude: churchConfig.map.defaultCenter.latitude,
  longitude: churchConfig.map.defaultCenter.longitude,
};

const CAMPUS_COORDINATES: Record<string, CampusCoordinate> = Object.fromEntries(
  churchConfig.campuses
    .filter(
      (campus) =>
        typeof campus.latitude === 'number' && typeof campus.longitude === 'number',
    )
    .map((campus) => [
      campus.id,
      { latitude: campus.latitude as number, longitude: campus.longitude as number },
    ]),
);

/**
 * Returns the approximate coordinate for a campus, or null when the campus
 * is unknown, online, or unassigned (no physical location to center on).
 */
export function getCampusCoordinate(
  campusId: string | null | undefined
): CampusCoordinate | null {
  if (!campusId) return null;
  return CAMPUS_COORDINATES[campusId] ?? null;
}
