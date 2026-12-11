// Shared helpers for walker stories (routes/stories.ts, routes/story-review.ts).
import { CHURCH_TIME_ZONE } from "./church";

/** Current posting guidelines version. Bump when the app's guideline text changes. */
export const STORY_GUIDELINES_VERSION = 1;

/** Stories one device may share per rolling 24 hours (429 after that). */
export const MAX_STORIES_PER_DAY = 5;

export const MAX_STORY_LENGTH = 1000;

/** Label the feed shows when the walker chose not to show a name. */
export const ANONYMOUS_LABEL = "A walker";

const MAX_LABEL_LENGTH = 30;

/**
 * The first word of a profile name, for "showName" stories. Null when there
 * is no usable name, so the feed falls back to "A walker". Only a first name
 * is ever shown, never a surname, email or phone.
 */
export function firstNameLabel(name: string | null | undefined): string | null {
  const first = (name ?? "").trim().split(/\s+/)[0] ?? "";
  const cleaned = first.replace(/[^\p{L}\p{M}'.-]/gu, "");
  if (!cleaned) return null;
  return cleaned.slice(0, MAX_LABEL_LENGTH);
}

/**
 * Normalizes a story body: trims, turns Windows line breaks into \n, drops
 * control characters, and collapses runs of blank lines. Returns null when
 * nothing is left.
 */
export function cleanStoryBody(body: string): string | null {
  const cleaned = body
    .replace(/\r\n?/g, "\n")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return cleaned.length > 0 ? cleaned : null;
}

function monthFormat(timeZone: string) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
  });
}
const churchMonthFormat = monthFormat(CHURCH_TIME_ZONE);

/**
 * YYYY-MM in the church's time zone. The feed shows the month a story was
 * shared, nothing finer.
 */
export function sharedMonth(date: Date, timeZone: string = CHURCH_TIME_ZONE): string {
  const format = timeZone === CHURCH_TIME_ZONE ? churchMonthFormat : monthFormat(timeZone);
  return format.format(date).slice(0, 7);
}
