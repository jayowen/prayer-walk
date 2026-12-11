// Profile rules shared by the app and the API server.
//
// MINIMUM_PROFILE_AGE is the one place to change the minimum age for creating
// a profile (name, email, phone, ZIP). The app's registration and Edit Profile
// screens, the in-app privacy policy and the server's PATCH /users/me check
// read it from here. The public privacy page (artifacts/privacy-policy) states
// both numbers in its text, so update it there too. 13 is the
// COPPA floor in the US: below it, collecting personal information needs
// verified parental consent.
export const MINIMUM_PROFILE_AGE = 13;

// Minimum age to host a group walk (planned, docs/group-walks). The server
// reports it as `canHostWalks` on the profile; hosting routes must check it.
export const HOST_MINIMUM_AGE = 18;

/** A calendar date with a 1-based month. */
export type CalendarDate = { year: number; month: number; day: number };

const ISO_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Oldest birth year accepted, so a typo like 0199 is caught. */
export const MIN_BIRTH_YEAR = 1900;

/**
 * Parses a YYYY-MM-DD string into a real calendar date, or null when the
 * string is malformed or names a day that does not exist (e.g. 2011-02-30).
 */
export function parseIsoDate(value: string): CalendarDate | null {
  const m = ISO_DATE_REGEX.exec(value);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1) return null;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day > daysInMonth) return null;
  return { year, month, day };
}

/** Formats a calendar date as YYYY-MM-DD. */
export function toIsoDate({ year, month, day }: CalendarDate): string {
  const pad = (n: number, w: number) => String(n).padStart(w, '0');
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;
}

/** Whole years between a birth date and `today`. */
export function ageOn(birth: CalendarDate, today: CalendarDate): number {
  let age = today.year - birth.year;
  if (today.month < birth.month || (today.month === birth.month && today.day < birth.day)) {
    age -= 1;
  }
  return age;
}

export type BirthDateCheck =
  | { ok: true }
  | { ok: false; reason: 'invalid' | 'underage' };

/** True when a stored YYYY-MM-DD birth date is at least HOST_MINIMUM_AGE. */
export function isOldEnoughToHost(birthDate: string | null, today: CalendarDate): boolean {
  const birth = birthDate ? parseIsoDate(birthDate) : null;
  return birth !== null && ageOn(birth, today) >= HOST_MINIMUM_AGE;
}

/**
 * Checks a birth date against MINIMUM_PROFILE_AGE as of `today`.
 * `invalid` covers malformed dates, dates in the future and years before
 * MIN_BIRTH_YEAR.
 */
export function checkBirthDate(birthDate: string, today: CalendarDate): BirthDateCheck {
  const birth = parseIsoDate(birthDate);
  if (!birth || birth.year < MIN_BIRTH_YEAR) return { ok: false, reason: 'invalid' };
  const age = ageOn(birth, today);
  if (age < 0 || toIsoDate(birth) > toIsoDate(today)) return { ok: false, reason: 'invalid' };
  if (age < MINIMUM_PROFILE_AGE) return { ok: false, reason: 'underage' };
  return { ok: true };
}
