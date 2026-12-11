import { describe, it, expect } from 'vitest';
import {
  APPROXIMATE_FIX_STREAK,
  createGpsQualityTracker,
  isAccuracyAcceptable,
  isTransientLocationError,
  WEAK_FIX_STREAK,
} from '../location/gps-quality';
import { MAX_ACCURACY_METERS } from '../geo';

describe('gps quality tracker', () => {
  it('starts waiting and turns good on an accepted fix', () => {
    const t = createGpsQualityTracker();
    expect(t.snapshot().quality).toBe('waiting');
    expect(t.observe(12).quality).toBe('good');
    expect(t.observe(undefined).quality).toBe('good');
  });

  it('accepts up to the accuracy filter and rejects beyond it', () => {
    expect(isAccuracyAcceptable(MAX_ACCURACY_METERS)).toBe(true);
    expect(isAccuracyAcceptable(MAX_ACCURACY_METERS + 1)).toBe(false);
    expect(isAccuracyAcceptable(null)).toBe(true);
  });

  it('shows the Precise Location state after consecutive approximate fixes', () => {
    const t = createGpsQualityTracker();
    for (let i = 1; i < APPROXIMATE_FIX_STREAK; i++) {
      expect(t.observe(1500).quality).not.toBe('approximate');
    }
    const snap = t.observe(1500);
    expect(snap.quality).toBe('approximate');
    expect(snap.rejectedCount).toBe(APPROXIMATE_FIX_STREAK);
  });

  it('treats 35-500 m fixes as a weak signal, not Precise Location off', () => {
    const t = createGpsQualityTracker();
    for (let i = 0; i < 10; i++) t.observe(120);
    expect(t.snapshot().quality).toBe('weak');
  });

  it('needs a few rejected fixes before showing weak', () => {
    const t = createGpsQualityTracker();
    t.observe(10);
    for (let i = 1; i < WEAK_FIX_STREAK; i++) expect(t.observe(80).quality).toBe('good');
    expect(t.observe(80).quality).toBe('weak');
  });

  it('a mid-range fix breaks the approximate streak', () => {
    const t = createGpsQualityTracker();
    for (let i = 0; i < APPROXIMATE_FIX_STREAK - 1; i++) t.observe(2000);
    t.observe(100);
    expect(t.observe(2000).quality).toBe('weak');
  });

  it('recovers to good, and reset clears everything', () => {
    const t = createGpsQualityTracker();
    for (let i = 0; i < APPROXIMATE_FIX_STREAK; i++) t.observe(3000);
    expect(t.observe(8).quality).toBe('good');
    t.reset();
    expect(t.snapshot()).toEqual({ quality: 'waiting', rejectedCount: 0 });
  });
});

describe('isTransientLocationError', () => {
  it('matches iOS location unknown', () => {
    expect(isTransientLocationError({ code: 0, message: 'whatever' })).toBe(true);
    expect(
      isTransientLocationError({ message: "The operation couldn't be completed. (kCLErrorDomain error 0.)" }),
    ).toBe(true);
    expect(isTransientLocationError(new Error('Location unknown'))).toBe(true);
  });

  it('does not match denial or other errors', () => {
    expect(isTransientLocationError({ code: 1, message: 'kCLErrorDomain error 1.' })).toBe(false);
    expect(isTransientLocationError(new Error('Location permission denied'))).toBe(false);
    expect(isTransientLocationError(null)).toBe(false);
  });
});
