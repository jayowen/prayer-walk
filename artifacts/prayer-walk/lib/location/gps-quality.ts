// Tracks whether incoming fixes are good enough to record, so the Walk
// screen can explain an empty route instead of looking frozen. Pure logic, no
// native imports, so it can be unit tested.
//
// With Precise Location off (iOS) or only approximate permission (Android),
// fixes arrive with accuracy in the kilometres and every one is dropped by
// the accuracy filter. Without this, the walk timer ran and nothing drew.
import { MAX_ACCURACY_METERS } from "@/lib/geo";

/** Fixes this inaccurate (or worse) look like approximate location. */
export const APPROXIMATE_ACCURACY_METERS = 500;
/** Consecutive approximate fixes before the Precise Location banner shows. */
export const APPROXIMATE_FIX_STREAK = 5;
/** Consecutive rejected fixes before the weak-signal note shows. */
export const WEAK_FIX_STREAK = 3;

export const PRECISE_LOCATION_OFF_MESSAGE =
  "Precise Location is off. Turn it on in Settings to record your route.";
export const WEAK_GPS_MESSAGE =
  "Weak GPS signal. Your route will fill in when it improves.";

/**
 * - `waiting`: no usable fix yet (just started)
 * - `good`: the latest fix passed the accuracy filter
 * - `weak`: recent fixes were rejected, but look like real GPS
 * - `approximate`: fixes look like Precise Location is off
 */
export type GpsQuality = "waiting" | "good" | "weak" | "approximate";

export interface GpsQualitySnapshot {
  quality: GpsQuality;
  /** Fixes rejected for accuracy since the tracker was reset. */
  rejectedCount: number;
}

export interface GpsQualityTracker {
  /** Records one fix's accuracy (metres; null/undefined means unknown). */
  observe: (accuracy: number | null | undefined) => GpsQualitySnapshot;
  reset: () => void;
  snapshot: () => GpsQualitySnapshot;
}

/** True when the walk store would accept this fix's accuracy. */
export function isAccuracyAcceptable(
  accuracy: number | null | undefined,
): boolean {
  return (
    accuracy == null ||
    !Number.isFinite(accuracy) ||
    accuracy <= MAX_ACCURACY_METERS
  );
}

export function createGpsQualityTracker(): GpsQualityTracker {
  let quality: GpsQuality = "waiting";
  let rejectedCount = 0;
  let rejectedStreak = 0;
  let approximateStreak = 0;

  const snapshot = (): GpsQualitySnapshot => ({ quality, rejectedCount });

  return {
    observe(accuracy) {
      if (isAccuracyAcceptable(accuracy)) {
        rejectedStreak = 0;
        approximateStreak = 0;
        quality = "good";
        return snapshot();
      }
      rejectedCount++;
      rejectedStreak++;
      if ((accuracy as number) >= APPROXIMATE_ACCURACY_METERS) {
        approximateStreak++;
      } else {
        approximateStreak = 0;
      }
      if (approximateStreak >= APPROXIMATE_FIX_STREAK) {
        quality = 'approximate';
      } else if (rejectedStreak >= WEAK_FIX_STREAK) {
        quality = 'weak';
      }
      return snapshot();
    },
    reset() {
      quality = "waiting";
      rejectedCount = 0;
      rejectedStreak = 0;
      approximateStreak = 0;
    },
    snapshot,
  };
}

/**
 * iOS reports kCLErrorLocationUnknown (code 0) while it is still getting a
 * fix, for example indoors or just after starting. It is transient and the
 * updates keep coming, so it must not show "Failed to access GPS".
 */
export function isTransientLocationError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const { code, message } = error as { code?: unknown; message?: unknown };
  if (code === 0 || code === "0" || code === "E_LOCATION_UNKNOWN") return true;
  if (typeof message === "string") {
    return /kCLErrorDomain error 0\b|kCLErrorLocationUnknown|location ?unknown/i.test(
      message,
    );
  }
  return false;
}
