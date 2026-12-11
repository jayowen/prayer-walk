// Church settings the server uses, read from lib/church-config/church.json.
import { churchConfig } from "@workspace/church-config";

export const CHURCH_NAME: string = churchConfig.church.name;
export const APP_NAME: string = churchConfig.app.name;

const DEFAULT_TIME_ZONE = "America/Chicago";

function resolveTimeZone(value: string | undefined): string {
  const zone = value?.trim() || DEFAULT_TIME_ZONE;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
  } catch {
    throw new Error(
      `church.timeZone "${zone}" in church.json is not a valid IANA time zone (for example "America/Chicago")`,
    );
  }
  return zone;
}

/**
 * The church's local IANA time zone (`church.timeZone` in church.json,
 * America/Chicago when it is not set). Used where the server turns a moment
 * into a calendar date for people to read: the community feed's walk date,
 * a story's month, the staff review page and the weekly admin stats.
 * Personal streaks use the walker's own phone time zone instead.
 */
export const CHURCH_TIME_ZONE: string = resolveTimeZone(
  churchConfig.church.timeZone,
);
