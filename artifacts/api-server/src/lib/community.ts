// Coarsening for the public community feed (GET /walks/community).
import { CHURCH_TIME_ZONE } from "./church";

const MINUTE_MS = 60_000;
const DURATION_STEP_MS = 5 * MINUTE_MS;
// The feed shows the walk's local date in the church's time zone.
function feedDateFormat(timeZone: string) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
}
const churchDateFormat = feedDateFormat(CHURCH_TIME_ZONE);

/**
 * Public feed timestamps are coarsened to reduce re-identification: startedAt
 * is the walk's calendar date in the church's time zone only, sent as noon UTC
 * on that date (still a date-time, and it shows as the same date in every time
 * zone from UTC-11 to UTC+11).
 * The app shows duration as endedAt - startedAt, so endedAt is that start
 * plus the real duration rounded to 5 minutes.
 */
export function coarsenWalkTimes(
  startedAt: Date,
  endedAt: Date,
  timeZone: string = CHURCH_TIME_ZONE,
) {
  const format =
    timeZone === CHURCH_TIME_ZONE ? churchDateFormat : feedDateFormat(timeZone);
  const day = format.format(startedAt); // YYYY-MM-DD
  const start = Date.parse(`${day}T12:00:00.000Z`);
  const durationMs =
    Math.round(
      Math.max(0, endedAt.getTime() - startedAt.getTime()) / DURATION_STEP_MS,
    ) * DURATION_STEP_MS;
  return {
    startedAt: new Date(start).toISOString(),
    endedAt: new Date(start + durationMs).toISOString(),
  };
}
