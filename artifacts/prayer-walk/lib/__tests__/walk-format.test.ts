import { describe, it, expect } from 'vitest';
import {
  displayCellCount,
  formatDurationBetween,
  formatRelativeDate,
  formatWalkStartTime,
  parseWalkDate,
} from '../walk-format';

describe('community feed tolerance', () => {
  it('reads a date-only startedAt as that local calendar day', () => {
    const d = parseWalkDate('2026-10-08')!;
    expect(d.getFullYear()).toBe(2026);
    expect(d.getMonth()).toBe(9);
    expect(d.getDate()).toBe(8);
  });

  it('labels a date-only value relative to today', () => {
    const now = new Date(2026, 9, 8, 21, 30);
    expect(formatRelativeDate('2026-10-08', now)).toBe('Today');
    expect(formatRelativeDate('2026-10-07', now)).toBe('Yesterday');
  });

  it('returns empty for a missing or broken date instead of Invalid Date', () => {
    expect(formatRelativeDate(undefined)).toBe('');
    expect(formatRelativeDate('not a date')).toBe('');
  });

  it('leaves out a duration it cannot compute', () => {
    expect(formatDurationBetween('2026-10-08', '2026-10-08T15:00:00Z')).toBeNull();
    expect(formatDurationBetween('2026-10-08T15:00:00Z', undefined)).toBeNull();
    expect(formatDurationBetween('2026-10-08T15:00:00Z', '2026-10-08T14:00:00Z')).toBeNull();
  });

  it('formats a full timestamp duration', () => {
    expect(formatDurationBetween('2026-10-08T15:00:00Z', '2026-10-08T15:25:00Z')).toBe('25m');
    expect(formatDurationBetween('2026-10-08T15:00:00Z', '2026-10-08T16:05:00Z')).toBe('1h 5m');
  });

  it('tolerates a missing cellCount', () => {
    expect(displayCellCount(undefined)).toBeNull();
    expect(displayCellCount(null)).toBeNull();
    expect(displayCellCount(4)).toBe(4);
  });
});

describe('formatWalkStartTime', () => {
  it('shows only the time for today and adds the day otherwise', () => {
    const now = new Date(2026, 9, 8, 18, 0);
    const today = formatWalkStartTime(new Date(2026, 9, 8, 15, 42).getTime(), now);
    expect(today).toMatch(/3:42/);
    const earlier = formatWalkStartTime(new Date(2026, 9, 6, 15, 42).getTime(), now);
    expect(earlier).toMatch(/3:42/);
    expect(earlier).not.toBe(today);
    expect(formatWalkStartTime(null, now)).toBe('earlier');
  });
});
