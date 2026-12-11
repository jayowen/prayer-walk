// Ended-walk lifecycle: endedAt is recorded at End Walk (not at Save), an
// unsaved ended walk is detected so Begin Walk can't overwrite it, stale
// interrupted walks are flagged, and failed saves can be deferred or dropped.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const storage = new Map<string, string>();
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: async (k: string) => storage.get(k) ?? null,
    setItem: async (k: string, v: string) => void storage.set(k, v),
    removeItem: async (k: string) => void storage.delete(k),
  },
}));

const createWalk = vi.fn();
vi.mock("@workspace/api-client-react", () => ({
  createWalk: (...args: unknown[]) => createWalk(...args),
}));

const {
  useWalkStore,
  selectHasUnsavedEndedWalk,
  selectIsStaleInterruptedWalk,
  isValidationFailure,
  resolveEndedAt,
  STALE_WALK_MS,
  OUTBOX_MAX_BACKOFF_MS,
} = await import("../walk-store");

const BASE_LAT = 39.0322;
const BASE_LNG = -94.6557;
const T0 = new Date("2026-09-01T12:00:00Z").getTime();

beforeEach(async () => {
  vi.useRealTimers();
  await useWalkStore.getState().purgeAllData();
  storage.clear();
  createWalk.mockReset();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
});

afterEach(() => {
  vi.useRealTimers();
});

function walkWithOnePoint() {
  const store = useWalkStore.getState();
  store.startWalk(2);
  store.addPoint(BASE_LAT, BASE_LNG, 5, Date.now());
}

describe("endedAt", () => {
  it("is recorded by endWalk and used by buildPayload instead of save time", () => {
    walkWithOnePoint();
    vi.setSystemTime(T0 + 20 * 60_000);
    useWalkStore.getState().endWalk();
    expect(useWalkStore.getState().endedAt).toBe(T0 + 20 * 60_000);

    // Member lingers on the summary for 10 minutes before saving.
    vi.setSystemTime(T0 + 30 * 60_000);
    const payload = useWalkStore.getState().buildPayload({});
    expect(payload.startedAt).toBe(new Date(T0).toISOString());
    expect(payload.endedAt).toBe(new Date(T0 + 20 * 60_000).toISOString());
  });

  it("accepts an explicit end time but never before startedAt or in the future", () => {
    walkWithOnePoint();
    vi.setSystemTime(T0 + 60_000);
    useWalkStore.getState().endWalk(T0 - 5_000);
    expect(useWalkStore.getState().endedAt).toBe(T0);

    useWalkStore.getState().startWalk();
    useWalkStore.getState().endWalk(Date.now() + 3 * 60 * 60_000);
    expect(useWalkStore.getState().endedAt).toBe(T0 + 60_000);
  });

  it("is clamped at payload time if the device clock moved backwards", () => {
    walkWithOnePoint();
    vi.setSystemTime(T0 + 10 * 60_000);
    useWalkStore.getState().endWalk();
    vi.setSystemTime(T0 + 5 * 60_000);
    const payload = useWalkStore.getState().buildPayload({});
    expect(new Date(payload.endedAt).getTime()).toBeLessThanOrEqual(Date.now());
    expect(new Date(payload.endedAt).getTime()).toBeGreaterThanOrEqual(T0);
  });

  it("falls back to the last fix for a walk ended by an older build", () => {
    useWalkStore.setState({
      isTracking: false,
      startedAt: T0 - 30 * 60_000,
      endedAt: null,
      routePoints: [
        { lat: BASE_LAT, lng: BASE_LNG, timestamp: T0 - 30 * 60_000 },
        { lat: BASE_LAT, lng: BASE_LNG, timestamp: T0 - 12 * 60_000 },
      ],
    });
    expect(resolveEndedAt(useWalkStore.getState())).toBe(T0 - 12 * 60_000);
  });

  it("is cleared when a new walk starts and by reset", () => {
    walkWithOnePoint();
    useWalkStore.getState().endWalk();
    useWalkStore.getState().startWalk();
    expect(useWalkStore.getState().endedAt).toBeNull();
    useWalkStore.getState().endWalk();
    useWalkStore.getState().reset();
    expect(useWalkStore.getState().endedAt).toBeNull();
  });
});

describe("unsaved ended walk detection", () => {
  it("flags an ended walk with route points until it is queued", async () => {
    walkWithOnePoint();
    expect(selectHasUnsavedEndedWalk(useWalkStore.getState())).toBe(false); // still tracking
    useWalkStore.getState().endWalk();
    expect(selectHasUnsavedEndedWalk(useWalkStore.getState())).toBe(true);

    const payload = useWalkStore.getState().buildPayload({});
    expect(payload.clientWalkId).toBe(useWalkStore.getState().walkId);
    await useWalkStore.getState().enqueueWalk(payload);
    expect(selectHasUnsavedEndedWalk(useWalkStore.getState())).toBe(false);
  });

  it("ignores an ended walk with no route points", () => {
    useWalkStore.getState().startWalk();
    useWalkStore.getState().endWalk();
    expect(selectHasUnsavedEndedWalk(useWalkStore.getState())).toBe(false);
  });

  it("keeps clientWalkId stable across re-saves of the same walk", () => {
    walkWithOnePoint();
    useWalkStore.getState().endWalk();
    const a = useWalkStore.getState().buildPayload({});
    const b = useWalkStore.getState().buildPayload({});
    expect(a.clientWalkId).toBe(b.clientWalkId);
  });

  it("persists endedAt, walkId and walkSaved", async () => {
    walkWithOnePoint();
    useWalkStore.getState().endWalk();
    const { flushWalkStorage } = await import("../walk-store");
    await flushWalkStorage();
    const persisted = JSON.parse(storage.get("prayer-walk-store") ?? "{}").state;
    expect(persisted.endedAt).toBe(T0);
    expect(persisted.walkId).toBe(useWalkStore.getState().walkId);
    expect(persisted.walkSaved).toBe(false);
  });
});

describe("stale interrupted walk", () => {
  function interrupted(lastFixAgoMs: number) {
    useWalkStore.setState({
      isTracking: true,
      isPaused: true,
      wasInterrupted: true,
      lastResumeAt: null,
      startedAt: Date.now() - lastFixAgoMs - 10 * 60_000,
      routePoints: [
        { lat: BASE_LAT, lng: BASE_LNG, timestamp: Date.now() - lastFixAgoMs },
      ],
    });
  }

  it("is not stale within two hours of the last fix", () => {
    interrupted(STALE_WALK_MS - 60_000);
    expect(selectIsStaleInterruptedWalk(useWalkStore.getState())).toBe(false);
  });

  it("is stale more than two hours after the last fix", () => {
    interrupted(STALE_WALK_MS + 60_000);
    expect(selectIsStaleInterruptedWalk(useWalkStore.getState())).toBe(true);
  });

  it("only applies to interrupted walks", () => {
    interrupted(STALE_WALK_MS + 60_000);
    useWalkStore.getState().clearInterrupted();
    expect(selectIsStaleInterruptedWalk(useWalkStore.getState())).toBe(false);
  });

  it("End and review ends at the last fix, not now", () => {
    interrupted(STALE_WALK_MS + 60_000);
    const lastFix = Date.now() - STALE_WALK_MS - 60_000;
    useWalkStore.getState().clearInterrupted();
    useWalkStore.getState().endWalk(lastFix);
    const s = useWalkStore.getState();
    expect(s.endedAt).toBe(lastFix);
    expect(selectHasUnsavedEndedWalk(s)).toBe(true);
  });
});

describe("failed save recovery", () => {
  async function failedSave(status: number) {
    walkWithOnePoint();
    useWalkStore.getState().endWalk();
    const payload = useWalkStore.getState().buildPayload({});
    await useWalkStore.getState().enqueueWalk(payload);
    createWalk.mockRejectedValueOnce(
      Object.assign(new Error("rejected"), { status }),
    );
    await useWalkStore.getState().flushOutbox();
    return payload.clientWalkId;
  }

  it("classifies a 400 as a validation failure that retrying cannot fix", async () => {
    const id = await failedSave(400);
    const item = useWalkStore.getState().outbox.find((i) => i.id === id);
    expect(item?.isPermanentFailure).toBe(true);
    expect(item?.lastStatus).toBe(400);
    expect(isValidationFailure(item)).toBe(true);
  });

  it("defers a non-validation failure for a later background retry", async () => {
    const id = await failedSave(403);
    expect(isValidationFailure(useWalkStore.getState().outbox[0])).toBe(false);
    await useWalkStore.getState().deferOutboxItem(id);
    const item = useWalkStore.getState().outbox.find((i) => i.id === id);
    expect(item?.isPermanentFailure).toBe(false);
    expect(item?.nextAttemptAt).toBe(Date.now() + OUTBOX_MAX_BACKOFF_MS);

    createWalk.mockResolvedValueOnce({});
    vi.setSystemTime(Date.now() + OUTBOX_MAX_BACKOFF_MS);
    const result = await useWalkStore.getState().flushOutbox();
    expect(result.uploaded).toBe(1);
    expect(useWalkStore.getState().outbox).toHaveLength(0);
  });

  it("removeOutboxItem drops a discarded walk", async () => {
    const id = await failedSave(400);
    await useWalkStore.getState().removeOutboxItem(id);
    expect(useWalkStore.getState().outbox).toHaveLength(0);
  });
});
