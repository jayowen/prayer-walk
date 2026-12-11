// Distance units follow the phone's region: miles in the US, the UK, Liberia
// and Myanmar, kilometres everywhere else. The server stores miles.

const MILE_REGIONS = new Set(["US", "GB", "LR", "MM", "PR", "GU", "VI", "AS", "MP"]);

export const METERS_PER_MILE = 1609.344;

export function regionFromLocale(locale: string | undefined): string | undefined {
  if (!locale) return undefined;
  const parts = locale.replace(/_/g, "-").split("-");
  for (let i = parts.length - 1; i >= 1; i--) {
    if (/^[A-Za-z]{2}$/.test(parts[i])) return parts[i].toUpperCase();
  }
  return undefined;
}

function deviceLocale(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale;
  } catch {
    return undefined;
  }
}

/** True when distances should show in miles. Unknown region keeps miles. */
export function usesMiles(locale: string | undefined = deviceLocale()): boolean {
  const region = regionFromLocale(locale);
  return region === undefined || MILE_REGIONS.has(region);
}

/** Label for the big stat cards: "Miles" or "Kilometers". */
export function distanceUnitLabel(miles = usesMiles()): string {
  return miles ? "Miles" : "Kilometers";
}

/** Distance in the display unit, from meters. */
export function metersToDisplay(m: number, miles = usesMiles()): number {
  return miles ? m / METERS_PER_MILE : m / 1000;
}

/** Distance in the display unit, from the server's miles. */
export function milesToDisplay(mi: number, miles = usesMiles()): number {
  return miles ? mi : (mi * METERS_PER_MILE) / 1000;
}

/** Short form for lists: "520 ft" / "2.31 mi", or "150 m" / "3.72 km". */
export function formatShortDistance(mi: number, miles = usesMiles()): string {
  if (miles) {
    if (mi < 0.1) return `${Math.round(mi * 5280)} ft`;
    return `${mi.toFixed(2)} mi`;
  }
  const km = (mi * METERS_PER_MILE) / 1000;
  if (km < 0.1) return `${Math.round(km * 1000)} m`;
  return `${km.toFixed(2)} km`;
}
