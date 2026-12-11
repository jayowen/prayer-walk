import { eq } from "drizzle-orm";
import { db, campusesTable } from "@workspace/db";
import type { CalendarDate } from "@workspace/profile-policy";
import { cached } from "./cache";

// Server-side checks layered on top of the generated zod schemas. The OpenAPI
// spec uses `type: number` (orval's zod.int() breaks on zod 3), so integer
// and cross-field rules live here.
//
// The app treats any 4xx on POST /walks (except 408/429) as a permanent
// failure and parks the walk on-device, so every bound below is deliberately
// loose: it rejects forged or corrupt payloads, never a real walk.

export const CLIENT_WALK_ID_REGEX = /^[A-Za-z0-9_-]{1,100}$/;
export const MAX_DISTANCE_MILES = 50;
// The app has no duration cap, and startedAt..endedAt is wall-clock time that
// includes pauses. A walk paused overnight, or recovered after the app was
// killed, can legitimately span more than 12 hours, so allow a full week.
export const MAX_WALK_DURATION_MS = 7 * 24 * 60 * 60_000;
// endedAt is the phone's clock. A phone set manually with the wrong DST or
// time zone is commonly off by exactly an hour, so allow 2 hours of skew.
export const MAX_FUTURE_SKEW_MS = 2 * 60 * 60_000;
// A clock correction mid-walk can make endedAt land slightly before startedAt
// on a very short walk; within this window we clamp instead of rejecting.
export const END_BEFORE_START_TOLERANCE_MS = 5 * 60_000;
export const MAX_CELLS = 5000;

/**
 * Upper bound on distinct cells for a walk of the given distance.
 *
 * Applied to the cells the server computes from routeJson (lib/route.ts).
 * Grid: flat-top hexes, 175 m edge (~300 m across). The app adds exactly one
 * cell per accepted GPS fix (no neighbor/buffer cells), deduped. Tracing hex
 * edges is the densest honest path and touches a new cell about every 175 m
 * (~9 per mile); 25 m GPS noise near vertices can add a few more. 40/mile
 * leaves 4x headroom.
 *
 * Distance is not credited across segment breaks (pause/resume, confirmed GPS
 * jumps), yet each break can add up to 2 cells at the new spot. The fixed 100
 * covers ~50 breaks with zero credited distance, e.g. a walk with many short
 * stops between streets.
 */
export function maxCellsForDistance(distanceMiles: number): number {
  return Math.min(MAX_CELLS, Math.ceil(distanceMiles * 40) + 100);
}

export type WalkBoundsInput = {
  clientWalkId: string;
  distanceMiles: number;
  partySize?: number;
  startedAt: Date;
  endedAt: Date;
  /** Distinct cells the server computed from routeJson. */
  cellCount: number;
};

/**
 * Returns an error message for an out-of-bounds walk, or null. May clamp
 * `endedAt` (see END_BEFORE_START_TOLERANCE_MS), so callers should use the
 * returned dates.
 */
export function checkWalkBounds(
  input: WalkBoundsInput,
  now = Date.now(),
): { error: string } | { startedAt: Date; endedAt: Date } {
  if (!CLIENT_WALK_ID_REGEX.test(input.clientWalkId)) {
    return { error: "clientWalkId must be 1-100 letters, digits, '_' or '-'" };
  }
  if (
    !Number.isFinite(input.distanceMiles) ||
    input.distanceMiles < 0 ||
    input.distanceMiles > MAX_DISTANCE_MILES
  ) {
    return {
      error: `distanceMiles must be between 0 and ${MAX_DISTANCE_MILES}`,
    };
  }
  if (
    input.partySize !== undefined &&
    (!Number.isInteger(input.partySize) ||
      input.partySize < 1 ||
      input.partySize > 100)
  ) {
    return { error: "partySize must be a whole number from 1 to 100" };
  }
  const start = input.startedAt.getTime();
  let end = input.endedAt.getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end)) {
    return { error: "startedAt and endedAt must be valid dates" };
  }
  if (end < start) {
    if (start - end > END_BEFORE_START_TOLERANCE_MS) {
      return { error: "endedAt must not be before startedAt" };
    }
    end = start;
  }
  if (end > now + MAX_FUTURE_SKEW_MS) {
    return { error: "endedAt is in the future" };
  }
  if (end - start > MAX_WALK_DURATION_MS) {
    return { error: "Walk duration is too long" };
  }
  if (input.cellCount > maxCellsForDistance(input.distanceMiles)) {
    return { error: "Too many cells for the walk distance" };
  }
  return { startedAt: new Date(start), endedAt: new Date(end) };
}

// Campus ids in the seed are lowercase slugs. Anything else is rejected
// before it can reach the database or a cache key.
export const CAMPUS_ID_REGEX = /^[a-z0-9-]{1,64}$/;

/** True when the campus id exists (the 'unassigned' sentinel is a real row). */
export async function campusExists(campusId: string): Promise<boolean> {
  if (!CAMPUS_ID_REGEX.test(campusId)) return false;
  const [row] = await db
    .select({ id: campusesTable.id })
    .from(campusesTable)
    .where(eq(campusesTable.id, campusId))
    .limit(1);
  return !!row;
}

/**
 * Validates the optional campusId filter on the public reads before it is
 * used as a cache key or in a query. Empty means "no filter". Checked against
 * the campus list, which is itself cached with the community snapshot.
 */
export async function checkPublicCampusId(
  campusId: string | undefined,
): Promise<{ campusId: string | undefined } | { error: string }> {
  if (!campusId) return { campusId: undefined };
  if (!CAMPUS_ID_REGEX.test(campusId)) return { error: "Unknown campusId" };
  const ids = await cached("campus-ids", async () => {
    const rows = await db.select({ id: campusesTable.id }).from(campusesTable);
    return new Set(rows.map((r) => r.id));
  });
  return ids.has(campusId) ? { campusId } : { error: "Unknown campusId" };
}

// Loose on purpose: one @, no spaces, a dot in the domain. Matches the app's
// own check in register.tsx, which requires a 2+ char TLD.
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Digits, spaces, + - ( ) . only, with 7-20 digits. The app sends
// "(555) 555-1234".
const PHONE_CHARS_REGEX = /^[0-9+\-(). ]+$/;

/** Validates optional contact fields; empty string and null mean "cleared". */
export function checkContactFields(input: {
  email?: string | null;
  phoneNumber?: string | null;
}): string | null {
  const email = input.email?.trim();
  if (email && !EMAIL_REGEX.test(email)) {
    return "email is not a valid email address";
  }
  const phone = input.phoneNumber?.trim();
  if (phone) {
    const digits = phone.replace(/\D/g, "").length;
    if (!PHONE_CHARS_REGEX.test(phone) || digits < 7 || digits > 20) {
      return "phoneNumber is not a valid phone number";
    }
  }
  return null;
}

/**
 * Strict boolean query flag: only the literal "true" (or "1") is true. The
 * generated schema uses zod.coerce.boolean(), which turns "false" into true.
 */
export function parseBooleanQuery(value: unknown): boolean {
  const v = Array.isArray(value) ? value[0] : value;
  return v === "true" || v === "1";
}

/**
 * "Today" for the age check, taken in the earliest time zone (UTC+14). The
 * app checks against the phone's local date, so on a birthday the server
 * never rejects a date the app accepted.
 */
export function ageCheckToday(now = Date.now()): CalendarDate {
  const d = new Date(now + 14 * 60 * 60_000);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
  };
}
