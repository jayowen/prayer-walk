import { describe, it, expect } from 'vitest';
import {
  clampPartySize,
  describeParty,
  MIN_PARTY_SIZE,
  MAX_PARTY_SIZE,
  PARTY_PRESETS,
} from '../party';

describe('clampPartySize', () => {
  it('returns MIN_PARTY_SIZE for values below the minimum', () => {
    expect(clampPartySize(0)).toBe(MIN_PARTY_SIZE);
    expect(clampPartySize(-10)).toBe(MIN_PARTY_SIZE);
  });

  it('returns MAX_PARTY_SIZE for values above the maximum', () => {
    expect(clampPartySize(101)).toBe(MAX_PARTY_SIZE);
    expect(clampPartySize(999)).toBe(MAX_PARTY_SIZE);
  });

  it('passes through valid values unchanged', () => {
    expect(clampPartySize(1)).toBe(1);
    expect(clampPartySize(50)).toBe(50);
    expect(clampPartySize(100)).toBe(100);
  });

  it('rounds fractional values', () => {
    expect(clampPartySize(2.4)).toBe(2);
    expect(clampPartySize(2.6)).toBe(3);
  });

  it('handles non-finite inputs gracefully', () => {
    expect(clampPartySize(NaN)).toBe(MIN_PARTY_SIZE);
    expect(clampPartySize(Infinity)).toBe(MIN_PARTY_SIZE);
    expect(clampPartySize(-Infinity)).toBe(MIN_PARTY_SIZE);
  });
});

describe('describeParty', () => {
  it('returns "Just me" for size 1', () => {
    expect(describeParty(1)).toBe('Just me');
  });

  it('returns singular "other person" for size 2', () => {
    expect(describeParty(2)).toBe('Me and 1 other person');
  });

  it('uses plural for sizes > 2', () => {
    expect(describeParty(3)).toBe('Me and 2 other people');
    expect(describeParty(10)).toBe('Me and 9 other people');
    expect(describeParty(100)).toBe('Me and 99 other people');
  });

  it('clamps out-of-range inputs before describing', () => {
    // 0 → clamped to 1
    expect(describeParty(0)).toBe('Just me');
    // 200 → clamped to 100
    expect(describeParty(200)).toBe('Me and 99 other people');
  });
});

describe('PARTY_PRESETS', () => {
  it('contains at least the solo preset', () => {
    expect(PARTY_PRESETS).toContain(1);
  });

  it('all presets are within the valid range', () => {
    for (const p of PARTY_PRESETS) {
      expect(p).toBeGreaterThanOrEqual(MIN_PARTY_SIZE);
      expect(p).toBeLessThanOrEqual(MAX_PARTY_SIZE);
    }
  });
});
