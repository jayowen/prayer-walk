// GPS filtering and walk-store core behaviour tests.
//
// Covers: accuracy filter, jitter filter, speed filter, jump-anchor
// detection/confirmation/cancellation, and segment-break semantics.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// ---- mocks ----------------------------------------------------------------
const storage = new Map<string, string>();
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (k: string) => storage.get(k) ?? null,
    setItem: async (k: string, v: string) => void storage.set(k, v),
    removeItem: async (k: string) => void storage.delete(k),
  },
}));

vi.mock('@workspace/api-client-react', () => ({
  createWalk: vi.fn(),
}));

const { useWalkStore } = await import('../walk-store');

// ---- helpers ---------------------------------------------------------------
// Arbitrary base coordinate (about 30 degrees north). We use tiny offsets (<25m) for normal
// movement and larger offsets to simulate jumps / speed violations.
const BASE_LAT = 39.0322;
const BASE_LNG = -94.6557;

/** Move `meters` north from (lat, lng). Approximate for test purposes. */
function moveNorth(lat: number, meters: number) {
  return lat + meters / 111_320;
}

/** Move `meters` east from (lat, lng). Approximate at BASE_LAT. */
function moveEast(lng: number, meters: number) {
  return lng + meters / (111_320 * Math.cos((BASE_LAT * Math.PI) / 180));
}

function startWalk() {
  useWalkStore.getState().startWalk(1);
}

function addPoint(
  lat: number,
  lng: number,
  opts: { accuracy?: number; timestamp?: number } = {},
) {
  // A fix arrives when it is taken; stale fixes are covered separately.
  if (opts.timestamp != null) vi.setSystemTime(opts.timestamp);
  useWalkStore.getState().addPoint(lat, lng, opts.accuracy, opts.timestamp);
}

// The walk starts at this clock time; fix timestamps below are relative to it.
const WALK_START = 1_000_000;

// ---- setup -----------------------------------------------------------------
beforeEach(async () => {
  await useWalkStore.getState().purgeAllData();
  storage.clear();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(WALK_START);
});

afterEach(() => {
  vi.useRealTimers();
});

// ============================================================
// Accuracy filter
// ============================================================
describe('accuracy filter', () => {
  it('accepts points with accuracy <= MAX_ACCURACY_METERS (35 m)', () => {
    startWalk();
    addPoint(BASE_LAT, BASE_LNG, { accuracy: 35 });
    expect(useWalkStore.getState().routePoints).toHaveLength(1);
  });

  it('drops points with accuracy > 35 m', () => {
    startWalk();
    addPoint(BASE_LAT, BASE_LNG); // first point (no accuracy)
    addPoint(moveNorth(BASE_LAT, 15), BASE_LNG, { accuracy: 36 });
    // The second point must be rejected.
    expect(useWalkStore.getState().routePoints).toHaveLength(1);
    expect(useWalkStore.getState().distanceMeters).toBe(0);
  });

  it('accepts points with no accuracy value', () => {
    startWalk();
    addPoint(BASE_LAT, BASE_LNG); // undefined accuracy → accepted
    expect(useWalkStore.getState().routePoints).toHaveLength(1);
  });
});

// ============================================================
// Jitter filter (< MIN_MOVEMENT_METERS = 8 m)
// ============================================================
describe('jitter filter', () => {
  it('does not accumulate distance for sub-8 m movement', () => {
    startWalk();
    const t0 = 1_000_000;
    addPoint(BASE_LAT, BASE_LNG, { timestamp: t0 });
    // Move 5 m north — below the 8 m threshold.
    addPoint(moveNorth(BASE_LAT, 5), BASE_LNG, { timestamp: t0 + 2_000 });
    expect(useWalkStore.getState().distanceMeters).toBe(0);
    // Route points should only contain the first point.
    expect(useWalkStore.getState().routePoints).toHaveLength(1);
  });

  it('updates the current position for sub-8 m movement (blue dot moves)', () => {
    startWalk();
    addPoint(BASE_LAT, BASE_LNG);
    const lat2 = moveNorth(BASE_LAT, 5);
    addPoint(lat2, BASE_LNG);
    expect(useWalkStore.getState().currentLat).toBeCloseTo(lat2, 5);
  });
});

// ============================================================
// Speed filter (> MAX_WALK_SPEED_MPS = 4 m/s)
// ============================================================
describe('speed filter', () => {
  it('drops points that imply driving speed', () => {
    startWalk();
    const t0 = 1_000_000;
    addPoint(BASE_LAT, BASE_LNG, { timestamp: t0 });
    // Move 10 m in 1 second = 10 m/s — clearly driving (> 4 m/s threshold).
    addPoint(moveNorth(BASE_LAT, 10), BASE_LNG, { timestamp: t0 + 1_000 });
    expect(useWalkStore.getState().routePoints).toHaveLength(1);
    expect(useWalkStore.getState().distanceMeters).toBe(0);
  });

  it('accepts points at normal walking speed', () => {
    startWalk();
    const t0 = 1_000_000;
    addPoint(BASE_LAT, BASE_LNG, { timestamp: t0 });
    // Move 10 m in 5 seconds = 2 m/s — below 4 m/s. But 10 m < JUMP_MIN(25),
    // so it's a normal point (>= MIN_MOVEMENT = 8 m).
    addPoint(moveNorth(BASE_LAT, 10), BASE_LNG, { timestamp: t0 + 5_000 });
    expect(useWalkStore.getState().routePoints).toHaveLength(2);
    expect(useWalkStore.getState().distanceMeters).toBeGreaterThan(0);
  });
});

// ============================================================
// Jump anchor (>= JUMP_MIN_METERS = 25 m in one step)
// ============================================================
describe('jump anchor', () => {
  it('holds a suspicious large displacement as an anchor, not a route point', () => {
    startWalk();
    const t0 = 1_000_000;
    addPoint(BASE_LAT, BASE_LNG, { timestamp: t0 });
    // Jump 30 m in 2 s = 15 m/s: too fast to be walking, and 30 m >=
    // JUMP_MIN (25 m), so it becomes a pending anchor rather than being
    // appended to the route.
    addPoint(moveNorth(BASE_LAT, 30), BASE_LNG, { timestamp: t0 + 2_000 });
    // Should NOT be added to route points yet.
    expect(useWalkStore.getState().routePoints).toHaveLength(1);
    expect(useWalkStore.getState().distanceMeters).toBe(0);
  });

  it('confirms a jump when the next fix is near the anchor — adds segment break', () => {
    startWalk();
    const t0 = 1_000_000;
    addPoint(BASE_LAT, BASE_LNG, { timestamp: t0 });

    // 30 m jump over 2 s = 15 m/s and >= JUMP_MIN (25 m) → stored as a
    // jump anchor, not appended.
    const jumpLat = moveNorth(BASE_LAT, 30);
    addPoint(jumpLat, BASE_LNG, { timestamp: t0 + 2_000 }); // → becomes anchor
    // Next fix near the anchor (3 m from it) confirms the relocation.
    addPoint(moveNorth(jumpLat, 3), BASE_LNG, { timestamp: t0 + 4_000 });

    const state = useWalkStore.getState();
    // Anchor + confirmation point appended after the original pre-jump point.
    expect(state.routePoints.length).toBeGreaterThanOrEqual(3);
    // A segment break must have been inserted at the boundary.
    expect(state.segmentBreaks.length).toBeGreaterThan(0);
    // The break should be after the original point (index > 0).
    expect(state.segmentBreaks[0]).toBeGreaterThan(0);
    // jumpAnchor cleared after confirmation.
    expect(state.jumpAnchor).toBeNull();
  });

  it('drops a spurious jump when the next fix returns near the original position', () => {
    startWalk();
    const t0 = 1_000_000;
    addPoint(BASE_LAT, BASE_LNG, { timestamp: t0 });

    const jumpLat = moveNorth(BASE_LAT, 30);
    // 30 m in 2 s = 15 m/s and ≥ JUMP_MIN → becomes anchor
    addPoint(jumpLat, BASE_LNG, { timestamp: t0 + 2_000 }); // → anchor

    // Next fix back at the original position (dToAnchor ≈ 30 m ≥ JUMP_MIN,
    // dBack from last real route point = 0 m < JUMP_MIN → spurious, drop anchor).
    addPoint(BASE_LAT, BASE_LNG, { timestamp: t0 + 4_000 });

    const state = useWalkStore.getState();
    // Anchor was dropped; no segment break inserted.
    expect(state.jumpAnchor).toBeNull();
    expect(state.segmentBreaks).toHaveLength(0);
  });
});

// ============================================================
// addPoint while paused / not tracking
// ============================================================
describe('addPoint guards', () => {
  it('does nothing when not tracking', () => {
    // No startWalk — store is idle.
    addPoint(BASE_LAT, BASE_LNG);
    expect(useWalkStore.getState().routePoints).toHaveLength(0);
  });

  it('does nothing while paused', () => {
    startWalk();
    addPoint(BASE_LAT, BASE_LNG);
    useWalkStore.getState().pauseWalk();
    addPoint(moveNorth(BASE_LAT, 10), BASE_LNG);
    expect(useWalkStore.getState().routePoints).toHaveLength(1);
  });
});

// ============================================================
// buildPayload — route decimation sanity check
// ============================================================
describe('buildPayload', () => {
  it('returns a payload with required fields', () => {
    startWalk();
    addPoint(BASE_LAT, BASE_LNG);
    useWalkStore.getState().endWalk();
    const payload = useWalkStore.getState().buildPayload({
      reflection: 'test',
      campusId: 'campus-1',
    });
    expect(payload.clientWalkId).toBeTruthy();
    expect(typeof payload.routeJson).toBe('string');
    expect(Array.isArray(payload.h3Cells)).toBe(true);
    expect(payload.distanceMiles).toBeGreaterThanOrEqual(0);
    expect(payload.partySize).toBe(1);
    expect(payload.reflection).toBe('test');
    expect(payload.campusId).toBe('campus-1');
  });

  it('reflection null when empty', () => {
    startWalk();
    useWalkStore.getState().endWalk();
    const payload = useWalkStore.getState().buildPayload({ reflection: null });
    expect(payload.reflection).toBeNull();
  });
});
