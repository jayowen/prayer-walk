// Outbox retry rules: which failures are permanent, backoff per status class,
// no persisted Infinity, re-running a flush when a walk is queued mid-flight,
// and the open-app retry timer.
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
  flushWalkStorage,
  nextOutboxAttemptAt,
  NEVER_RETRY_AT,
  OUTBOX_BASE_BACKOFF_MS,
  OUTBOX_MAX_BACKOFF_MS,
} = await import("../walk-store");
const { outboxTimerDelay, startOutboxScheduler, MIN_OUTBOX_TIMER_MS } =
  await import("../outbox-scheduler");

const T0 = new Date("2026-10-01T12:00:00Z").getTime();

function payload(id: string) {
  return {
    clientWalkId: id,
    routeJson: "[]",
    h3Cells: [],
    distanceMiles: 0.5,
    partySize: 1,
    campusId: null,
    neighborhood: null,
    reflection: null,
    startedAt: new Date(T0).toISOString(),
    endedAt: new Date(T0 + 60_000).toISOString(),
  };
}

async function failWith(status: number) {
  await useWalkStore.getState().enqueueWalk(payload(`w-${status}`));
  createWalk.mockRejectedValueOnce(
    Object.assign(new Error("nope"), { status }),
  );
  await useWalkStore.getState().flushOutbox();
  return useWalkStore.getState().outbox.find((i) => i.id === `w-${status}`)!;
}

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

describe("failure classification", () => {
  it.each([400, 413, 422])(
    "%i is a permanent failure with a finite nextAttemptAt",
    async (status) => {
      const item = await failWith(status);
      expect(item.isPermanentFailure).toBe(true);
      expect(item.nextAttemptAt).toBe(NEVER_RETRY_AT);
      await flushWalkStorage();
      const persisted = JSON.parse(storage.get("prayer-walk-outbox")!).state
        .outbox[0];
      expect(persisted.nextAttemptAt).toBe(NEVER_RETRY_AT);
    },
  );

  it.each([401, 403, 404, 409])(
    "%i retries in the background at the maximum backoff",
    async (status) => {
      const item = await failWith(status);
      expect(item.isPermanentFailure).toBe(false);
      expect(item.nextAttemptAt).toBe(T0 + OUTBOX_MAX_BACKOFF_MS);
    },
  );

  it.each([0, 408, 429, 500, 503])(
    "%i retries on the exponential schedule",
    async (status) => {
      const item = await failWith(status);
      expect(item.isPermanentFailure).toBe(false);
      expect(item.nextAttemptAt).toBe(T0 + OUTBOX_BASE_BACKOFF_MS);
    },
  );

  it("treats an error with no status (network failure) as retryable", async () => {
    await useWalkStore.getState().enqueueWalk(payload("net"));
    createWalk.mockRejectedValueOnce(new TypeError("Network request failed"));
    await useWalkStore.getState().flushOutbox();
    const item = useWalkStore.getState().outbox[0];
    expect(item.isPermanentFailure).toBe(false);
    expect(item.lastStatus).toBe(0);
  });
});

describe("rehydration repairs Infinity persisted by older builds", () => {
  it("turns a null nextAttemptAt into NEVER_RETRY_AT or 0", async () => {
    storage.set(
      "prayer-walk-store",
      JSON.stringify({
        state: {
          outbox: [
            {
              id: "p",
              payload: payload("p"),
              attempts: 1,
              nextAttemptAt: null,
              isPermanentFailure: true,
            },
            {
              id: "r",
              payload: payload("r"),
              attempts: 1,
              nextAttemptAt: null,
            },
          ],
        },
        version: 0,
      }),
    );
    await useWalkStore.persist.rehydrate();
    const [p, r] = useWalkStore.getState().outbox;
    expect(p.nextAttemptAt).toBe(NEVER_RETRY_AT);
    expect(r.nextAttemptAt).toBe(0);
  });
});

describe("in-flight flush", () => {
  it("uploads a walk queued while another upload was in flight", async () => {
    let release!: () => void;
    createWalk.mockImplementationOnce(
      () => new Promise<void>((resolve) => (release = resolve)),
    );
    createWalk.mockResolvedValue({});

    await useWalkStore.getState().enqueueWalk(payload("first"));
    const flush = useWalkStore.getState().flushOutbox();
    await vi.waitFor(() => expect(createWalk).toHaveBeenCalledTimes(1));

    // Saved while the first upload is still running; its own flush call
    // joins the in-flight one.
    await useWalkStore.getState().enqueueWalk(payload("second"));
    const joined = useWalkStore.getState().flushOutbox();
    release();
    const result = await flush;
    await joined;

    expect(createWalk).toHaveBeenCalledTimes(2);
    expect(result.uploaded).toBe(2);
    expect(useWalkStore.getState().outbox).toHaveLength(0);
  });

  it("does not retry a failed item twice in one flush", async () => {
    createWalk.mockRejectedValue(
      Object.assign(new Error("down"), { status: 503 }),
    );
    await useWalkStore.getState().enqueueWalk(payload("x"));
    await useWalkStore.getState().flushOutbox();
    expect(createWalk).toHaveBeenCalledTimes(1);
  });
});

describe("retry timer", () => {
  it("nextOutboxAttemptAt ignores permanent failures", () => {
    expect(
      nextOutboxAttemptAt([
        {
          id: "a",
          payload: payload("a"),
          attempts: 1,
          nextAttemptAt: NEVER_RETRY_AT,
          isPermanentFailure: true,
        },
        {
          id: "b",
          payload: payload("b"),
          attempts: 1,
          nextAttemptAt: T0 + 5_000,
        },
        {
          id: "c",
          payload: payload("c"),
          attempts: 1,
          nextAttemptAt: T0 + 2_000,
        },
      ]),
    ).toBe(T0 + 2_000);
    expect(nextOutboxAttemptAt([])).toBeNull();
  });

  it("outboxTimerDelay waits until the earliest retry, never less than the minimum", () => {
    const item = (at: number) => ({
      id: String(at),
      payload: payload("z"),
      attempts: 1,
      nextAttemptAt: at,
    });
    expect(outboxTimerDelay([item(T0 + 45_000)], T0)).toBe(45_000);
    expect(outboxTimerDelay([item(T0 - 5_000)], T0)).toBe(MIN_OUTBOX_TIMER_MS);
    expect(outboxTimerDelay([], T0)).toBeNull();
  });

  it("flushes once after hydration and again when the backoff expires", async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(T0);
    await useWalkStore.getState().enqueueWalk(payload("later"));
    createWalk.mockRejectedValueOnce(
      Object.assign(new Error("down"), { status: 503 }),
    );
    createWalk.mockResolvedValueOnce({});

    const flush = vi.fn(() => useWalkStore.getState().flushOutbox());
    const stop = startOutboxScheduler(flush);
    // Store already hydrated: the first flush runs immediately and fails.
    expect(flush).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(0);
    expect(useWalkStore.getState().outbox[0].attempts).toBe(1);

    await vi.advanceTimersByTimeAsync(OUTBOX_BASE_BACKOFF_MS - 1_000);
    expect(createWalk).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(createWalk).toHaveBeenCalledTimes(2);
    expect(useWalkStore.getState().outbox).toHaveLength(0);
    stop();
  });
});

describe("flushOutbox options", () => {
  it("resetBackoff retries network failures now, not other backed-off items", async () => {
    await useWalkStore.getState().enqueueWalk(payload("net"));
    await useWalkStore.getState().enqueueWalk(payload("srv"));
    createWalk
      .mockRejectedValueOnce(Object.assign(new TypeError("offline"), { status: 0 }))
      .mockRejectedValueOnce(Object.assign(new Error("down"), { status: 503 }));
    await useWalkStore.getState().flushOutbox();
    expect(createWalk).toHaveBeenCalledTimes(2);

    // Plain flush: both still backing off.
    await useWalkStore.getState().flushOutbox();
    expect(createWalk).toHaveBeenCalledTimes(2);

    createWalk.mockResolvedValue({});
    const result = await useWalkStore.getState().flushOutbox({ resetBackoff: true });
    expect(createWalk).toHaveBeenCalledTimes(3);
    expect(result.uploaded).toBe(1);
    expect(useWalkStore.getState().outbox.map((i) => i.id)).toEqual(["srv"]);
  });

  it("onlyIds uploads just the named walk", async () => {
    await useWalkStore.getState().enqueueWalk(payload("old"));
    await useWalkStore.getState().enqueueWalk(payload("new"));
    createWalk.mockResolvedValue({});
    await useWalkStore.getState().flushOutbox({ onlyIds: ["new"] });
    expect(createWalk).toHaveBeenCalledTimes(1);
    expect(createWalk.mock.calls[0][0].clientWalkId).toBe("new");
    expect(useWalkStore.getState().outbox.map((i) => i.id)).toEqual(["old"]);
  });

  it("retryOutbox(ids) retries a backed-off walk with its updated reflection", async () => {
    await useWalkStore.getState().enqueueWalk(payload("mine"));
    await useWalkStore.getState().enqueueWalk(payload("other"));
    createWalk.mockRejectedValue(Object.assign(new Error("down"), { status: 503 }));
    await useWalkStore.getState().flushOutbox();
    createWalk.mockReset();
    createWalk.mockResolvedValue({});

    await useWalkStore.getState().updateOutboxReflection("mine", "Edited after failure");
    await useWalkStore.getState().retryOutbox(["mine"]);
    expect(createWalk).toHaveBeenCalledTimes(1);
    expect(createWalk.mock.calls[0][0]).toMatchObject({
      clientWalkId: "mine",
      reflection: "Edited after failure",
    });
    expect(useWalkStore.getState().outbox.map((i) => i.id)).toEqual(["other"]);
  });
});
