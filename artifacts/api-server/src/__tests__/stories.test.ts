import { describe, expect, it } from "vitest";
import { cleanStoryBody, firstNameLabel, sharedMonth } from "../lib/stories";

describe("firstNameLabel", () => {
  it("keeps only the first name", () => {
    expect(firstNameLabel("Maria Lopez")).toBe("Maria");
    expect(firstNameLabel("  José-Luis  O'Brien ")).toBe("José-Luis");
  });
  it("falls back to null for empty or symbol-only names", () => {
    expect(firstNameLabel(null)).toBeNull();
    expect(firstNameLabel("   ")).toBeNull();
    expect(firstNameLabel("@@@ Smith")).toBeNull();
  });
});

describe("cleanStoryBody", () => {
  it("trims, normalizes line breaks and collapses blank runs", () => {
    expect(cleanStoryBody("  a\r\n\r\n\r\n\r\nb\u0007  ")).toBe("a\n\nb");
  });
  it("returns null when nothing is left", () => {
    expect(cleanStoryBody(" \n\t ")).toBeNull();
  });
});

describe("sharedMonth", () => {
  it("uses the month in the given time zone", () => {
    // 03:00 UTC on Jan 1 is still Dec 31 in US Eastern time.
    expect(sharedMonth(new Date("2027-01-01T03:00:00Z"), "America/New_York")).toBe("2026-12");
    expect(sharedMonth(new Date("2027-01-01T03:00:00Z"), "UTC")).toBe("2027-01");
  });
});
