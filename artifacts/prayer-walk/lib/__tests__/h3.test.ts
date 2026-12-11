import { describe, it, expect } from 'vitest';
import {
  latLngToH3,
  h3ToCoordinates,
  h3ToCenter,
  isValidCellId,
  H2_CELL_REGEX,
  HEX_EDGE_METERS,
} from '../h3';

describe('isValidCellId', () => {
  it('accepts valid positive cell ids', () => {
    expect(isValidCellId('h2_0_0')).toBe(true);
    expect(isValidCellId('h2_42_-7')).toBe(true);
    expect(isValidCellId('h2_-100_200')).toBe(true);
  });

  it('rejects malformed ids', () => {
    expect(isValidCellId('')).toBe(false);
    expect(isValidCellId('h3_0_0')).toBe(false);
    expect(isValidCellId('h2_0')).toBe(false);
    expect(isValidCellId('h2_a_b')).toBe(false);
    expect(isValidCellId('h2_1.5_2')).toBe(false);
  });
});

describe('latLngToH3', () => {
  it('returns a string matching the h2 cell id format', () => {
    const cell = latLngToH3(39.0322, -94.6557);
    expect(H2_CELL_REGEX.test(cell)).toBe(true);
  });

  it('returns the same cell for nearby points (same hex)', () => {
    // Two points <1m apart should land in the same cell.
    const a = latLngToH3(39.0322, -94.6557);
    const b = latLngToH3(39.03221, -94.65571);
    expect(a).toBe(b);
  });

  it('returns different cells for points > HEX_EDGE_METERS apart', () => {
    // Move ~500 m north — definitely different cell
    const a = latLngToH3(39.0322, -94.6557);
    const b = latLngToH3(39.0367, -94.6557); // ~500 m north
    expect(a).not.toBe(b);
  });

  it('is deterministic', () => {
    const lat = 39.0322;
    const lng = -94.6557;
    expect(latLngToH3(lat, lng)).toBe(latLngToH3(lat, lng));
  });
});

describe('h3ToCenter', () => {
  it('returns null for invalid cell ids', () => {
    expect(h3ToCenter('invalid')).toBeNull();
    expect(h3ToCenter('')).toBeNull();
  });

  it('round-trips through latLngToH3 near the test coordinate', () => {
    const lat = 39.0322;
    const lng = -94.6557;
    const cellId = latLngToH3(lat, lng);
    const center = h3ToCenter(cellId);
    expect(center).not.toBeNull();
    // The center of the cell should land back in the same cell.
    const roundTripped = latLngToH3(center!.latitude, center!.longitude);
    expect(roundTripped).toBe(cellId);
  });

  it('returns lat/lng within plausible bounds', () => {
    const cell = latLngToH3(39.0322, -94.6557);
    const center = h3ToCenter(cell);
    expect(center!.latitude).toBeGreaterThan(35);
    expect(center!.latitude).toBeLessThan(45);
    expect(center!.longitude).toBeGreaterThan(-100);
    expect(center!.longitude).toBeLessThan(-85);
  });
});

describe('h3ToCoordinates', () => {
  it('returns empty array for invalid cell id', () => {
    expect(h3ToCoordinates('invalid')).toEqual([]);
    expect(h3ToCoordinates('')).toEqual([]);
  });

  it('returns exactly 6 vertices for a valid cell', () => {
    const cell = latLngToH3(39.0322, -94.6557);
    const coords = h3ToCoordinates(cell);
    expect(coords).toHaveLength(6);
  });

  it('each vertex has latitude and longitude', () => {
    const cell = latLngToH3(39.0322, -94.6557);
    const coords = h3ToCoordinates(cell);
    for (const c of coords) {
      expect(typeof c.latitude).toBe('number');
      expect(typeof c.longitude).toBe('number');
      expect(isFinite(c.latitude)).toBe(true);
      expect(isFinite(c.longitude)).toBe(true);
    }
  });

  it('vertices are within ~2× HEX_EDGE_METERS of the center', async () => {
    const { haversineMeters } = await import('../geo');
    const cell = latLngToH3(39.0322, -94.6557);
    const center = h3ToCenter(cell)!;
    const coords = h3ToCoordinates(cell);
    const maxDist = HEX_EDGE_METERS * 2;
    for (const c of coords) {
      const d = haversineMeters(
        center.latitude,
        center.longitude,
        c.latitude,
        c.longitude,
      );
      expect(d).toBeLessThan(maxDist);
    }
  });

  it('returns the same polygon deterministically', () => {
    const cell = latLngToH3(39.0322, -94.6557);
    const a = h3ToCoordinates(cell);
    const b = h3ToCoordinates(cell);
    expect(a).toEqual(b);
  });
});
