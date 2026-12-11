import { describe, it, expect } from "vitest";
import { formatShortDistance, milesToDisplay, regionFromLocale, usesMiles } from "../units";

describe("units", () => {
  it("reads the region from a locale", () => {
    expect(regionFromLocale("en-US")).toBe("US");
    expect(regionFromLocale("en_AU")).toBe("AU");
    expect(regionFromLocale("zh-Hant-TW")).toBe("TW");
    expect(regionFromLocale("en")).toBeUndefined();
  });

  it("uses miles in the US and UK, kilometres elsewhere", () => {
    expect(usesMiles("en-US")).toBe(true);
    expect(usesMiles("en-GB")).toBe(true);
    expect(usesMiles("en-CA")).toBe(false);
    expect(usesMiles("en-AU")).toBe(false);
    expect(usesMiles("en")).toBe(true);
  });

  it("formats short distances", () => {
    expect(formatShortDistance(2.31, true)).toBe("2.31 mi");
    expect(formatShortDistance(0.05, true)).toBe("264 ft");
    expect(formatShortDistance(1, false)).toBe("1.61 km");
    expect(formatShortDistance(0.05, false)).toBe("80 m");
    expect(milesToDisplay(1, false)).toBeCloseTo(1.609, 3);
  });
});
