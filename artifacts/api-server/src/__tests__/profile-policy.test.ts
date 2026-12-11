import { describe, expect, it } from "vitest";
import {
  HOST_MINIMUM_AGE,
  MINIMUM_PROFILE_AGE,
  ageOn,
  isOldEnoughToHost,
  checkBirthDate,
  parseIsoDate,
} from "@workspace/profile-policy";
import { ageCheckToday } from "../lib/validation";

const today = { year: 2026, month: 12, day: 10 };
const yearsAgo = (n: number, monthDay = "12-10") =>
  `${today.year - n}-${monthDay}`;

describe("profile minimum age", () => {
  it("accepts someone turning the minimum age today", () => {
    expect(checkBirthDate(yearsAgo(MINIMUM_PROFILE_AGE), today)).toEqual({
      ok: true,
    });
  });

  it("refuses someone whose birthday is tomorrow", () => {
    expect(
      checkBirthDate(yearsAgo(MINIMUM_PROFILE_AGE, "12-11"), today),
    ).toEqual({ ok: false, reason: "underage" });
  });

  it("rejects impossible, future and implausibly old dates", () => {
    for (const d of ["2011-02-30", "2011-13-01", "11-02-2011", "2027-01-01", "1899-12-31", ""]) {
      expect(checkBirthDate(d, today)).toEqual({ ok: false, reason: "invalid" });
    }
  });

  it("hosting needs the hosting age", () => {
    expect(isOldEnoughToHost(yearsAgo(HOST_MINIMUM_AGE), today)).toBe(true);
    expect(isOldEnoughToHost(yearsAgo(HOST_MINIMUM_AGE, "12-11"), today)).toBe(false);
    expect(isOldEnoughToHost(null, today)).toBe(false);
  });

  it("handles leap days", () => {
    expect(parseIsoDate("2012-02-29")).toEqual({ year: 2012, month: 2, day: 29 });
    expect(parseIsoDate("2013-02-29")).toBeNull();
    expect(ageOn({ year: 2012, month: 2, day: 29 }, { year: 2025, month: 2, day: 28 })).toBe(12);
    expect(ageOn({ year: 2012, month: 2, day: 29 }, { year: 2025, month: 3, day: 1 })).toBe(13);
  });

  it("server 'today' is the date in UTC+14, never behind the phone", () => {
    // 2026-12-10 11:00 UTC is already 12-11 in UTC+14.
    expect(ageCheckToday(Date.UTC(2026, 11, 10, 11))).toEqual({
      year: 2026,
      month: 12,
      day: 11,
    });
  });
});
