// The app reads campuses, map center and recordings from church settings.
import { describe, it, expect } from 'vitest';
import { churchConfig } from '@workspace/church-config';
import { DEFAULT_MAP_CENTER, getCampusCoordinate } from '../../constants/campuses';
import { hasRecording } from '../recordings';

describe('campus coordinates from church.json', () => {
  it('returns coordinates for campuses that have them and null otherwise', () => {
    for (const campus of churchConfig.campuses) {
      const coord = getCampusCoordinate(campus.id);
      if (typeof campus.latitude === 'number') {
        expect(coord).toEqual({ latitude: campus.latitude, longitude: campus.longitude });
      } else {
        expect(coord).toBeNull();
      }
    }
    expect(getCampusCoordinate('unassigned')).toBeNull();
    expect(getCampusCoordinate(null)).toBeNull();
  });

  it('uses map.defaultCenter as the fallback center', () => {
    expect(DEFAULT_MAP_CENTER).toEqual(churchConfig.map.defaultCenter);
  });
});

describe('optional recordings', () => {
  it('reports no recording for unknown or missing ids', () => {
    expect(hasRecording('prompt', 'no-such-prompt')).toBe(false);
    expect(hasRecording('passage', null)).toBe(false);
  });
});
