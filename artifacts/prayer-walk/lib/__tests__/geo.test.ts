import { describe, it, expect } from 'vitest';
import {
  haversineMeters,
  metersToMiles,
  METERS_PER_MILE,
  MAX_ACCURACY_METERS,
  MIN_MOVEMENT_METERS,
  MAX_WALK_SPEED_MPS,
  JUMP_MIN_METERS,
} from '../geo';

describe('haversineMeters', () => {
  it('returns 0 for identical coordinates', () => {
    expect(haversineMeters(39.0322, -94.6557, 39.0322, -94.6557)).toBe(0);
  });

  it('calculates ~111 km per degree of latitude', () => {
    const d = haversineMeters(0, 0, 1, 0);
    // One degree of latitude ≈ 111,195 m
    expect(d).toBeCloseTo(111195, -2);
  });

  it('calculates ~110 km per degree of longitude at equator', () => {
    const d = haversineMeters(0, 0, 0, 1);
    expect(d).toBeCloseTo(111195, -2);
  });

  it('longitude degree shrinks at higher latitude', () => {
    const atEquator = haversineMeters(0, 0, 0, 1);
    const atJax = haversineMeters(30, 0, 30, 1);
    expect(atJax).toBeLessThan(atEquator);
    // cos(30°) ≈ 0.866
    expect(atJax / atEquator).toBeCloseTo(Math.cos((30 * Math.PI) / 180), 1);
  });

  it('is symmetric', () => {
    const a = haversineMeters(39.03, -94.65, 39.04, -94.66);
    const b = haversineMeters(39.04, -94.66, 39.03, -94.65);
    expect(a).toBeCloseTo(b, 6);
  });

  it('measures ~10 m for a tiny displacement', () => {
    // ~9e-5 degrees lat ≈ 10 m
    const d = haversineMeters(39.0322, -94.6557, 39.03229, -94.6557);
    expect(d).toBeGreaterThan(5);
    expect(d).toBeLessThan(15);
  });
});

describe('metersToMiles', () => {
  it('converts 0 meters to 0 miles', () => {
    expect(metersToMiles(0)).toBe(0);
  });

  it('converts 1 mile exactly', () => {
    expect(metersToMiles(METERS_PER_MILE)).toBeCloseTo(1, 6);
  });

  it('converts 1000 meters to ~0.621 miles', () => {
    expect(metersToMiles(1000)).toBeCloseTo(0.6213711923, 4);
  });
});

describe('GPS filtering constants', () => {
  it('MAX_ACCURACY_METERS is 35', () => {
    expect(MAX_ACCURACY_METERS).toBe(35);
  });

  it('MIN_MOVEMENT_METERS is 8', () => {
    expect(MIN_MOVEMENT_METERS).toBe(8);
  });

  it('MAX_WALK_SPEED_MPS is 4 (~9 mph)', () => {
    expect(MAX_WALK_SPEED_MPS).toBe(4);
  });

  it('JUMP_MIN_METERS is 25', () => {
    expect(JUMP_MIN_METERS).toBe(25);
  });
});
