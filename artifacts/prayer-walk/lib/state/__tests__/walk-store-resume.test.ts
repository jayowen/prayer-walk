// Interrupted-walk resume lifecycle test.
//
// Verifies the exact sequence that walk.tsx executes after the store is
// rehydrated with wasInterrupted=true (app was killed mid-walk):
//   clearInterrupted() → resumeWalk() → markSegmentBreak() → startWatcher()
//
// The GPS watcher is not available in the test environment, but the critical
// invariant is that isPaused becomes false after resumeWalk(), so subsequent
// addPoint() calls are accepted rather than silently dropped.
import { describe, it, expect, vi, beforeEach } from 'vitest';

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

const BASE_LAT = 39.0322;
const BASE_LNG = -94.6557;

beforeEach(async () => {
  await useWalkStore.getState().purgeAllData();
  storage.clear();
});

// ============================================================
// Simulated interrupted-walk rehydration
// ============================================================

function simulateInterruptedRehydration() {
  // The persist middleware's onRehydrateStorage sets isPaused=true and
  // wasInterrupted=true when the store is rehydrated while isTracking=true.
  // We simulate that state directly by patching the store internals.
  //
  // This mirrors what onRehydrateStorage does:
  //   state.isPaused = true
  //   state.lastResumeAt = null
  //   state.wasInterrupted = true
  useWalkStore.setState({
    isTracking: true,
    isPaused: true,
    wasInterrupted: true,
    lastResumeAt: null,
    routePoints: [{ lat: BASE_LAT, lng: BASE_LNG, timestamp: Date.now() - 30_000 }],
    segmentBreaks: [],
    distanceMeters: 0,
    partySize: 1,
    startedAt: Date.now() - 600_000, // started 10 min ago
    activeMsBase: 300_000, // 5 min of tracked time
    h3Cells: [],
  });
}

describe('interrupted-walk resume lifecycle', () => {
  it('addPoint is silently dropped while in the interrupted (paused) state', () => {
    simulateInterruptedRehydration();

    const before = useWalkStore.getState().routePoints.length;
    useWalkStore.getState().addPoint(BASE_LAT, BASE_LNG);
    // Still paused — point must be rejected.
    expect(useWalkStore.getState().routePoints.length).toBe(before);
  });

  it('resumeWalk() clears isPaused so addPoint is subsequently accepted', () => {
    simulateInterruptedRehydration();

    // This is the sequence walk.tsx now executes (BUG-1 fix):
    //   clearInterrupted() → resumeWalk() → markSegmentBreak() → startWatcher()
    const store = useWalkStore.getState();
    store.clearInterrupted();
    store.resumeWalk();
    store.markSegmentBreak();
    // startWatcher() is mocked in the native environment; we skip it here
    // but verify the store state that makes it effective.

    const state = useWalkStore.getState();
    expect(state.wasInterrupted).toBe(false);
    expect(state.isPaused).toBe(false);
    expect(state.lastResumeAt).not.toBeNull();
    // A new segment break was inserted so the resumed GPS trace starts cleanly.
    expect(state.segmentBreaks.length).toBeGreaterThan(0);
  });

  it('GPS points are accepted after the interrupted-resume sequence', () => {
    simulateInterruptedRehydration();

    const store = useWalkStore.getState();
    store.clearInterrupted();
    store.resumeWalk();
    store.markSegmentBreak();

    const before = useWalkStore.getState().routePoints.length;
    // Move enough to exceed the 8 m jitter filter.
    const newLat = BASE_LAT + 15 / 111_320;
    useWalkStore.getState().addPoint(newLat, BASE_LNG);

    // Point was accepted — the GPS watcher restart bug (BUG-1) would have
    // left isPaused=true, silently dropping this point.
    expect(useWalkStore.getState().routePoints.length).toBe(before + 1);
    expect(useWalkStore.getState().distanceMeters).toBeGreaterThan(0);
  });

  it('wasInterrupted flag is false after clearInterrupted()', () => {
    simulateInterruptedRehydration();
    expect(useWalkStore.getState().wasInterrupted).toBe(true);
    useWalkStore.getState().clearInterrupted();
    expect(useWalkStore.getState().wasInterrupted).toBe(false);
  });

  it('activeMsBase accumulates correctly after resumeWalk()', () => {
    simulateInterruptedRehydration();
    const baseMs = useWalkStore.getState().activeMsBase; // 300_000

    useWalkStore.getState().clearInterrupted();
    useWalkStore.getState().resumeWalk();

    // activeMsBase should still be the pre-interruption total; time since
    // resumeWalk() is tracked via lastResumeAt, not activeMsBase yet.
    expect(useWalkStore.getState().activeMsBase).toBe(baseMs);
    expect(useWalkStore.getState().lastResumeAt).toBeGreaterThan(0);
  });
});
