// Shared contact-field rules for register.tsx and the profile editor, so a
// guest adding details later and a member registering are held to one rule.
// The server's checks are looser (7-20 digits, ZIP up to 10 characters).

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * Formats phone input as the user types. US numbers (no leading "+") get
 * "(555) 555-1234" formatting and stop at 10 digits. A number that starts
 * with "+" is international: digits and single spaces are kept as typed, up
 * to 15 digits (the E.164 maximum).
 */
export function formatPhone(raw: string): string {
  const trimmed = raw.trimStart();
  if (trimmed.startsWith("+")) {
    let out = "+";
    let digits = 0;
    for (const ch of trimmed.slice(1)) {
      if (/\d/.test(ch)) {
        if (digits >= 15) continue;
        out += ch;
        digits += 1;
      } else if ((ch === " " || ch === "-") && digits > 0 && !/[ -]$/.test(out)) {
        out += " ";
      }
    }
    return out;
  }
  const digits = raw.replace(/\D/g, "").slice(0, 10);
  if (digits.length === 0) return "";
  if (digits.length <= 3) return `(${digits}`;
  if (digits.length <= 6) return `(${digits.slice(0, 3)}) ${digits.slice(3)}`;
  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
}

/** Phone error message, or null when valid. Empty input is the caller's call. */
export function phoneError(formatted: string): string | null {
  const digits = formatted.replace(/\D/g, "").length;
  if (formatted.trim().startsWith("+")) {
    return digits >= 7 && digits <= 15
      ? null
      : "Please enter your full number, starting with + and your country code.";
  }
  return digits === 10
    ? null
    : "Please enter a 10-digit US number, or start with + and your country code.";
}

/** ZIP or postal code: letters, digits, spaces and hyphens, 3-10 characters. */
export function normalizePostalCode(raw: string): string {
  return raw.replace(/[^A-Za-z0-9 -]/g, "").toUpperCase().slice(0, 10);
}

export function isValidPostalCode(code: string): boolean {
  const c = code.trim();
  return /^[A-Z0-9][A-Z0-9 -]{1,8}[A-Z0-9]$/i.test(c);
}
