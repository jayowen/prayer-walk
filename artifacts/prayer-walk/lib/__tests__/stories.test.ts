import { describe, expect, it, vi } from 'vitest';

vi.mock('@react-native-async-storage/async-storage', () => ({ default: {} }));

const { firstName, formatSharedMonth, storyStatusLabel } = await import('../stories');

describe('formatSharedMonth', () => {
  it('formats YYYY-MM', () => {
    expect(formatSharedMonth('2026-12')).toBe('December 2026');
    expect(formatSharedMonth('2027-01')).toBe('January 2027');
  });
  it('leaves anything else alone', () => {
    expect(formatSharedMonth('2026-13')).toBe('2026-13');
    expect(formatSharedMonth('soon')).toBe('soon');
  });
});

describe('firstName', () => {
  it('matches the server label rule', () => {
    expect(firstName('Maria Lopez')).toBe('Maria');
    expect(firstName('  ')).toBeNull();
    expect(firstName(null)).toBeNull();
  });
});

describe('storyStatusLabel', () => {
  it('has a label for every status', () => {
    for (const s of ['pending', 'approved', 'declined', 'reported']) {
      expect(storyStatusLabel(s)).not.toBe('');
    }
  });
});
