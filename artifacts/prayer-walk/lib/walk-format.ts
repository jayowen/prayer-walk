// Display helpers for walk times and the community feed. Pure, so they can
// be unit tested.

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Parses an API timestamp. A date-only value ("2026-10-08") is a calendar
 * day, so it is read as local midnight; `new Date("2026-10-08")` would read
 * it as UTC and show the previous day anywhere west of UTC. Returns null for
 * missing or unparseable values.
 */
export function parseWalkDate(value: string | null | undefined): Date | null {
  if (typeof value !== 'string' || value.length === 0) return null;
  const m = DATE_ONLY.exec(value);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** True when the value carries a time of day, not only a date. */
export function hasTimeOfDay(value: string | null | undefined): boolean {
  return typeof value === 'string' && !DATE_ONLY.test(value) && parseWalkDate(value) != null;
}

/** "Today", "Yesterday", or a short date. Empty string when unknown. */
export function formatRelativeDate(value: string | null | undefined, now = new Date()): string {
  const date = parseWalkDate(value);
  if (!date) return '';
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (date.toDateString() === now.toDateString()) return 'Today';
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

/**
 * "25m" or "1h 5m" between two timestamps. Null when either side is missing,
 * date-only, or the span is negative, so the card can leave it out.
 */
export function formatDurationBetween(
  start: string | null | undefined,
  end: string | null | undefined,
): string | null {
  if (!hasTimeOfDay(start) || !hasTimeOfDay(end)) return null;
  const ms = parseWalkDate(end)!.getTime() - parseWalkDate(start)!.getTime();
  if (!Number.isFinite(ms) || ms < 0) return null;
  const mins = Math.floor(ms / 60000);
  if (mins < 60) return `${mins}m`;
  return `${Math.floor(mins / 60)}h ${mins % 60}m`;
}

/** A cell count the card can show, or null when the API left it out. */
export function displayCellCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

/** "3:42 PM" today, otherwise "Oct 6, 3:42 PM". */
export function formatWalkStartTime(epochMs: number | null | undefined, now = new Date()): string {
  if (epochMs == null || !Number.isFinite(epochMs)) return 'earlier';
  const d = new Date(epochMs);
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return time;
  const day = d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return `${day}, ${time}`;
}
