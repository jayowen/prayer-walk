// Walk tracking fixes: sparse fixes while locked, the blue dot under a jump
// anchor, stale fixes, stationary drift, segment-break dedupe, crash recovery
// of active time and deliberate pauses, and the zero-point save guard.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const storage = new Map<string, string>();
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: async (k: string) => storage.get(k) ?? null,
    setItem: async (k: string, v: string) => void storage.set(k, v),
    removeItem: async (k: string) => void storage.delete(k),
  },
}));

vi.mock("@workspace/api-client-react", () => ({
  createWalk: vi.fn(),
}));

const {
  useWalkStore,
  recoverInterruptedWalk,
  selectCanSaveWalk,
  SPARSE_FIX_MAX_GAP_MS,
} = await import("../walk-store");
const { MAX_WALK_SPEED_MPS } = await import("../../geo");
const { applyLocationBatch } = await import("../../location/apply-locations");

const BASE_LAT = 39.0322;
const BASE_LNG = -94.6557;
const T0 = new Date("2026-10-01T12:00:00Z").getTime();

const north = (lat: number, meters: number) => lat + meters / 111_320;

/** Delivers a fix taken `atMs` after T0, arriving `lagMs` later. */
function fix(
  meters: number,
  atMs: number,
  opts: { accuracy?: number; lagMs?: number } = {},
) {
  vi.setSystemTime(T0 + atMs + (opts.lagMs ?? 0));
  useWalkStore
    .getState()
    .addPoint(north(BASE_LAT, meters), BASE_LNG, opts.accuracy, T0 + atMs);
}

beforeEach(async () => {
  vi.useRealTimers();
  await useWalkStore.getState().purgeAllData();
  storage.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
  useWalkStore.getState().startWalk(1);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("sparse fixes (phone locked, slow updates)", () => {
  it("credits a 40 m fix 20 s later as walking, not a jump", () => {
    fix(0, 0);
    fix(40, 20_000); // 2 m/s
    const s = useWalkStore.getState();
    expect(s.routePoints).toHaveLength(2);
    expect(s.jumpAnchor).toBeNull();
    expect(s.distanceMeters).toBeGreaterThan(39);
    expect(s.segmentBreaks).toHaveLength(0);
  });

  it("holds a fast 40 m fix as a jump anchor", () => {
    fix(0, 0);
    fix(40, 2_000); // 20 m/s
    const s = useWalkStore.getState();
    expect(s.routePoints).toHaveLength(1);
    expect(s.jumpAnchor).not.toBeNull();
    expect(s.distanceMeters).toBe(0);
  });

  it("holds a fix after a long gap as a jump anchor even at walking pace", () => {
    fix(0, 0);
    const gap = SPARSE_FIX_MAX_GAP_MS + 30_000;
    fix(MAX_WALK_SPEED_MPS * (gap / 1000) * 0.5, gap);
    expect(useWalkStore.getState().jumpAnchor).not.toBeNull();
    expect(useWalkStore.getState().routePoints).toHaveLength(1);
  });

  it("moves the blue dot while a jump anchor is held", () => {
    fix(0, 0);
    fix(40, 2_000);
    expect(useWalkStore.getState().currentLat).toBeCloseTo(
      north(BASE_LAT, 40),
      6,
    );
    fix(80, 3_000); // somewhere else again: becomes the new anchor
    const s = useWalkStore.getState();
    expect(s.jumpAnchor).not.toBeNull();
    expect(s.currentLat).toBeCloseTo(north(BASE_LAT, 80), 6);
  });
});

describe("stale fixes", () => {
  it("ignores a cached fix taken before the walk started", () => {
    vi.setSystemTime(T0 + 1_000);
    useWalkStore.getState().addPoint(BASE_LAT, BASE_LNG, 5, T0 - 1);
    expect(useWalkStore.getState().routePoints).toHaveLength(0);
  });

  it("ignores a fix taken before the last resume", () => {
    fix(0, 0);
    vi.setSystemTime(T0 + 60_000);
    useWalkStore.getState().pauseWalk();
    vi.setSystemTime(T0 + 120_000);
    useWalkStore.getState().resumeWalk();
    // Taken while paused, delivered just after resume.
    useWalkStore
      .getState()
      .addPoint(north(BASE_LAT, 20), BASE_LNG, 5, T0 + 119_000);
    expect(useWalkStore.getState().routePoints).toHaveLength(1);
  });

  it("keeps a fix that arrives long after it was taken", () => {
    fix(0, 0);
    fix(15, 10_000, { lagMs: 45_000 });
    expect(useWalkStore.getState().routePoints).toHaveLength(2);
    expect(useWalkStore.getState().distanceMeters).toBeCloseTo(15, 0);
  });

  it("credits a batch delivered 45 s late across 300 m of walking", () => {
    fix(0, 0);
    // 20 fixes, 15 m apart, every 10 s (1.5 m/s), all handed over at once
    // 45 s after the last one was taken, newest first.
    const lastAt = 200_000;
    vi.setSystemTime(T0 + lastAt + 45_000);
    const batch = Array.from({ length: 20 }, (_, i) => ({
      timestamp: T0 + (i + 1) * 10_000,
      coords: { latitude: north(BASE_LAT, (i + 1) * 15), longitude: BASE_LNG, accuracy: 5 },
    })).reverse();
    applyLocationBatch(batch, useWalkStore.getState().addPoint);
    const s = useWalkStore.getState();
    expect(s.routePoints).toHaveLength(21);
    expect(s.jumpAnchor).toBeNull();
    expect(s.segmentBreaks).toHaveLength(0);
    expect(s.distanceMeters).toBeCloseTo(300, 0);
  });

  it("still drops a late fix taken before the walk started", () => {
    vi.setSystemTime(T0 + 45_000);
    applyLocationBatch(
      [{ timestamp: T0 - 5_000, coords: { latitude: BASE_LAT, longitude: BASE_LNG, accuracy: 5 } }],
      useWalkStore.getState().addPoint,
    );
    expect(useWalkStore.getState().routePoints).toHaveLength(0);
  });
});

describe("stationary drift", () => {
  it("does not append movement inside the last point's accuracy radius", () => {
    fix(0, 0, { accuracy: 20 });
    fix(15, 10_000, { accuracy: 5 }); // 15 m < 20 m accuracy
    expect(useWalkStore.getState().routePoints).toHaveLength(1);
    expect(useWalkStore.getState().distanceMeters).toBe(0);
  });

  it("does not append movement inside the new point's accuracy radius", () => {
    fix(0, 0, { accuracy: 5 });
    fix(12, 10_000, { accuracy: 15 });
    expect(useWalkStore.getState().routePoints).toHaveLength(1);
  });

  it("appends movement beyond both accuracy radii", () => {
    fix(0, 0, { accuracy: 5 });
    fix(12, 10_000, { accuracy: 10 });
    expect(useWalkStore.getState().routePoints).toHaveLength(2);
  });
});

describe("segment breaks", () => {
  it("pause then resume adds a single break", () => {
    fix(0, 0);
    fix(10, 5_000);
    useWalkStore.getState().pauseWalk();
    useWalkStore.getState().resumeWalk();
    useWalkStore.getState().markSegmentBreak();
    expect(useWalkStore.getState().segmentBreaks).toEqual([2]);
  });

  it("never adds a break at index 0", () => {
    useWalkStore.getState().pauseWalk();
    useWalkStore.getState().resumeWalk();
    expect(useWalkStore.getState().segmentBreaks).toEqual([]);
  });
});

describe("crash recovery", () => {
  it("credits active time up to the last fix, not the time the app was closed", () => {
    const recovered = recoverInterruptedWalk({
      isTracking: true,
      isPaused: false,
      pausedByUser: false,
      activeMsBase: 60_000,
      lastResumeAt: T0,
      lastFixAt: T0 + 150_000,
      routePoints: [{ lat: BASE_LAT, lng: BASE_LNG, timestamp: T0 + 120_000 }],
    });
    expect(recovered).toEqual({
      isPaused: true,
      pausedByUser: false,
      activeMsBase: 210_000,
      lastResumeAt: null,
      wasInterrupted: true,
    });
  });

  it("keeps a deliberately paused walk paused and not interrupted", () => {
    const recovered = recoverInterruptedWalk({
      isTracking: true,
      isPaused: true,
      pausedByUser: true,
      activeMsBase: 90_000,
      lastResumeAt: null,
      lastFixAt: T0,
      routePoints: [],
    });
    expect(recovered.isPaused).toBe(true);
    expect(recovered.wasInterrupted).toBe(false);
    expect(recovered.activeMsBase).toBe(90_000);
  });

  it("persists lastResumeAt and pausedByUser, and recovers them on relaunch", async () => {
    fix(0, 0);
    fix(10, 30_000);
    const { flushWalkStorage } = await import("../walk-store");
    await flushWalkStorage();
    const persisted = JSON.parse(storage.get("prayer-walk-store") ?? "{}").state;
    expect(persisted.lastResumeAt).toBe(T0);
    expect(persisted.pausedByUser).toBe(false);

    // Relaunch three hours later.
    vi.setSystemTime(T0 + 3 * 60 * 60_000);
    await useWalkStore.persist.rehydrate();
    const s = useWalkStore.getState();
    expect(s.isPaused).toBe(true);
    expect(s.wasInterrupted).toBe(true);
    expect(s.activeMsBase).toBe(30_000);
  });

  it("a user pause survives a relaunch", async () => {
    fix(0, 0);
    vi.setSystemTime(T0 + 45_000);
    useWalkStore.getState().pauseWalk();
    const { flushWalkStorage } = await import("../walk-store");
    await flushWalkStorage();
    vi.setSystemTime(T0 + 60 * 60_000);
    await useWalkStore.persist.rehydrate();
    const s = useWalkStore.getState();
    expect(s.isPaused).toBe(true);
    expect(s.pausedByUser).toBe(true);
    expect(s.wasInterrupted).toBe(false);
    expect(s.activeMsBase).toBe(45_000);
  });

  it("an automatic pause is resumable as an interrupted walk", () => {
    fix(0, 0);
    useWalkStore.getState().pauseWalk(false);
    expect(useWalkStore.getState().pausedByUser).toBe(false);
  });
});

describe("zero-point walks", () => {
  it("cannot be saved", () => {
    useWalkStore.getState().endWalk();
    expect(selectCanSaveWalk(useWalkStore.getState())).toBe(false);
  });

  it("can be saved once a fix is recorded", () => {
    fix(0, 0);
    useWalkStore.getState().endWalk();
    expect(selectCanSaveWalk(useWalkStore.getState())).toBe(true);
  });
});
