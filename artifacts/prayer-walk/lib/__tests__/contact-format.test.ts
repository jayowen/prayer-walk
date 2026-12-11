import { describe, it, expect } from "vitest";
import { EMAIL_RE, formatPhone, isValidPostalCode, normalizePostalCode, phoneError } from "../contact-format";

describe("formatPhone", () => {
  it("formats progressively as digits are typed", () => {
    expect(formatPhone("")).toBe("");
    expect(formatPhone("9")).toBe("(9");
    expect(formatPhone("555")).toBe("(555");
    expect(formatPhone("5555")).toBe("(555) 5");
    expect(formatPhone("555555")).toBe("(555) 555");
    expect(formatPhone("5555551")).toBe("(555) 555-1");
    expect(formatPhone("5555551234")).toBe("(555) 555-1234");
  });

  it("drops non-digits and stops at 10 digits", () => {
    expect(formatPhone("(555) 555-1234 ext 9")).toBe("(555) 555-1234");
    expect(formatPhone("1 555")).toBe("(155) 5");
    // A leading + is an international number and is kept as typed.
    expect(formatPhone("+1 555")).toBe("+1 555");
  });

  it("is stable when re-applied to its own output", () => {
    const once = formatPhone("5555551234");
    expect(formatPhone(once)).toBe(once);
  });
});

describe("EMAIL_RE", () => {
  it("accepts normal addresses and rejects obvious typos", () => {
    expect(EMAIL_RE.test("walker@example.org")).toBe(true);
    expect(EMAIL_RE.test("walker@example")).toBe(false);
    expect(EMAIL_RE.test("walker example.org")).toBe(false);
  });
});

describe("international phone numbers", () => {
  it("keeps + numbers as typed, collapsing separators", () => {
    expect(formatPhone("+44 20 7946 0958")).toBe("+44 20 7946 0958");
    expect(formatPhone("+61-412--345-678")).toBe("+61 412 345 678");
    expect(formatPhone("+1234567890123456789")).toBe("+123456789012345");
  });

  it("validates US and international numbers", () => {
    expect(phoneError("(555) 555-1234")).toBeNull();
    expect(phoneError("(555) 555")).not.toBeNull();
    expect(phoneError("+44 20 7946 0958")).toBeNull();
    expect(phoneError("+44 20")).not.toBeNull();
  });
});

describe("postal codes", () => {
  it("accepts US ZIPs and common international formats", () => {
    for (const c of ["32202", "32202-1234", "M5V 3L9", "SW1A 1AA", "2000", "0110", "1010"]) {
      expect(isValidPostalCode(c)).toBe(true);
    }
  });

  it("rejects junk and normalizes input", () => {
    expect(isValidPostalCode("1")).toBe(false);
    expect(isValidPostalCode("-123")).toBe(false);
    expect(normalizePostalCode("m5v 3l9!")).toBe("M5V 3L9");
  });
});
