import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  MINIMUM_PROFILE_AGE,
  checkBirthDate,
  parseIsoDate,
  toIsoDate,
  type CalendarDate,
} from '@workspace/profile-policy';

export { MINIMUM_PROFILE_AGE };

// Set once someone enters a birth date under MINIMUM_PROFILE_AGE. The
// registration and Edit Profile forms stay closed on this device afterwards,
// so the date can't simply be changed and resubmitted (FTC guidance for a
// neutral age screen). Kept through account deletion on purpose.
const KEY = 'prayer-walk-age-gate-blocked';

export async function isAgeGateBlocked(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(KEY)) === '1';
  } catch {
    return false;
  }
}

export async function markAgeGateBlocked(): Promise<void> {
  try {
    await AsyncStorage.setItem(KEY, '1');
  } catch {
    // Non-fatal: the server still refuses the profile.
  }
}

/** Formats typed digits as MM/DD/YYYY while the user types. */
export function formatBirthDateInput(text: string): string {
  const d = text.replace(/\D/g, '').slice(0, 8);
  if (d.length <= 2) return d;
  if (d.length <= 4) return `${d.slice(0, 2)}/${d.slice(2)}`;
  return `${d.slice(0, 2)}/${d.slice(2, 4)}/${d.slice(4)}`;
}

/** MM/DD/YYYY to YYYY-MM-DD, or null when it isn't a real date. */
export function birthDateInputToIso(text: string): string | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text.trim());
  if (!m) return null;
  const date = parseIsoDate(`${m[3]}-${m[1]}-${m[2]}`);
  return date ? toIsoDate(date) : null;
}

function localToday(now = new Date()): CalendarDate {
  return { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() };
}

export type BirthDateResult =
  | { ok: true; iso: string }
  | { ok: false; reason: 'empty' | 'invalid' | 'underage' };

/** Validates the MM/DD/YYYY field against the phone's local date. */
export function checkBirthDateInput(text: string): BirthDateResult {
  if (!text.trim()) return { ok: false, reason: 'empty' };
  const iso = birthDateInputToIso(text);
  if (!iso) return { ok: false, reason: 'invalid' };
  const check = checkBirthDate(iso, localToday());
  return check.ok ? { ok: true, iso } : { ok: false, reason: check.reason };
}

export const UNDERAGE_MESSAGE =
  `You need to be ${MINIMUM_PROFILE_AGE} or older to create a profile. ` +
  'You can still go on prayer walks without one.';

export const BIRTH_DATE_ERRORS: Record<Exclude<BirthDateResult, { ok: true }>['reason'], string> = {
  empty: 'Please enter your date of birth.',
  invalid: 'That date doesn\u2019t look right. Use MM/DD/YYYY.',
  underage: UNDERAGE_MESSAGE,
};

/** True when a request failed because the server refused the age. */
export function isUnderageError(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { status?: unknown }).status === 403;
}
