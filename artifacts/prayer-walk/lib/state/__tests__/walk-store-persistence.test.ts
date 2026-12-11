// Persistence layer: lazy serialization, the outbox under its own key,
// backward-compatible reads of the old combined format, versioning, and
// hydration that always finishes even when stored data is corrupt.
import { describe, it, expect, vi, beforeEach } from "vitest";

const storage = new Map<string, string>();
const setItem = vi.fn(async (k: string, v: string) => void storage.set(k, v));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: async (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => setItem(k, v),
    removeItem: async (k: string) => void storage.delete(k),
  },
}));

vi.mock("@workspace/api-client-react", () => ({
  createWalk: vi.fn(),
}));

const {
  useWalkStore,
  flushWalkStorage,
  walkStorageSerializeCount,
  isWalkStoreHydrated,
  waitForWalkStoreHydration,
  migrateWalkState,
  WALK_STORE_KEY,
  OUTBOX_STORE_KEY,
  WALK_STORE_VERSION,
} = await import("../walk-store");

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
    startedAt: new Date().toISOString(),
    endedAt: new Date().toISOString(),
  };
}

const item = (id: string) => ({
  id,
  payload: payload(id),
  attempts: 0,
  nextAttemptAt: 0,
});

beforeEach(async () => {
  await useWalkStore.getState().purgeAllData();
  storage.clear();
  setItem.mockClear();
});

describe("lazy serialization", () => {
  it("does not serialize on every update inside the throttle window", async () => {
    useWalkStore.getState().startWalk(1);
    await flushWalkStorage();
    const before = walkStorageSerializeCount();
    for (let i = 0; i < 25; i++)
      useWalkStore.getState().setPartySize((i % 5) + 1);
    // Still inside the 4 s window: nothing serialized yet.
    expect(walkStorageSerializeCount()).toBe(before);
    await flushWalkStorage();
    // One commit, and only the walk key: the outbox did not change.
    expect(walkStorageSerializeCount()).toBe(before + 1);
  });

  it("stores the outbox under its own key, not in the walk key", async () => {
    await useWalkStore.getState().enqueueWalk(payload("w1"));
    const walk = JSON.parse(storage.get(WALK_STORE_KEY)!);
    const outbox = JSON.parse(storage.get(OUTBOX_STORE_KEY)!);
    expect(walk.state.outbox).toBeUndefined();
    expect(walk.version).toBe(WALK_STORE_VERSION);
    expect(outbox.state.outbox.map((i: { id: string }) => i.id)).toEqual([
      "w1",
    ]);
  });

  it("persists the reflection draft", async () => {
    useWalkStore.getState().setReflectionDraft("Prayed for the school");
    await flushWalkStorage();
    expect(JSON.parse(storage.get(WALK_STORE_KEY)!).state.reflectionDraft).toBe(
      "Prayed for the school",
    );
    useWalkStore.setState({ reflectionDraft: "" });
    await useWalkStore.persist.rehydrate();
    expect(useWalkStore.getState().reflectionDraft).toBe(
      "Prayed for the school",
    );
  });
});

describe("reading older data", () => {
  it("loads the outbox from the old combined format and rewrites it split", async () => {
    storage.set(
      WALK_STORE_KEY,
      JSON.stringify({
        state: { isTracking: false, partySize: 3, outbox: [item("legacy")] },
        version: 0,
      }),
    );
    await useWalkStore.persist.rehydrate();
    expect(useWalkStore.getState().outbox.map((i) => i.id)).toEqual(["legacy"]);
    expect(useWalkStore.getState().partySize).toBe(3);
    await flushWalkStorage();
    expect(JSON.parse(storage.get(OUTBOX_STORE_KEY)!).state.outbox[0].id).toBe(
      "legacy",
    );
    expect(
      JSON.parse(storage.get(WALK_STORE_KEY)!).state.outbox,
    ).toBeUndefined();
    expect(JSON.parse(storage.get(WALK_STORE_KEY)!).version).toBe(
      WALK_STORE_VERSION,
    );
  });

  it("prefers the outbox key over a stale legacy copy", async () => {
    storage.set(
      WALK_STORE_KEY,
      JSON.stringify({ state: { outbox: [item("old")] }, version: 0 }),
    );
    storage.set(
      OUTBOX_STORE_KEY,
      JSON.stringify({ state: { outbox: [item("new")] }, version: 1 }),
    );
    await useWalkStore.persist.rehydrate();
    expect(useWalkStore.getState().outbox.map((i) => i.id)).toEqual(["new"]);
  });

  it("keeps queued walks for a version from a newer build", () => {
    const migrated = migrateWalkState(
      {
        isTracking: true,
        routePoints: [{ lat: 1, lng: 2 }],
        outbox: [item("keep")],
      },
      WALK_STORE_VERSION + 1,
    );
    expect(migrated.outbox.map((i) => i.id)).toEqual(["keep"]);
    expect(migrated.isTracking).toBeUndefined();
  });
});

describe("hydration never hangs", () => {
  it("finishes with corrupt walk data and still loads the outbox", async () => {
    storage.set(WALK_STORE_KEY, "{not json");
    storage.set(
      OUTBOX_STORE_KEY,
      JSON.stringify({ state: { outbox: [item("safe")] }, version: 1 }),
    );
    await useWalkStore.persist.rehydrate();
    expect(isWalkStoreHydrated()).toBe(true);
    await waitForWalkStoreHydration();
    expect(useWalkStore.getState().isTracking).toBe(false);
    expect(useWalkStore.getState().outbox.map((i) => i.id)).toEqual(["safe"]);
  });

  it("finishes empty when everything stored is corrupt", async () => {
    storage.set(WALK_STORE_KEY, "garbage");
    storage.set(OUTBOX_STORE_KEY, "{");
    await useWalkStore.persist.rehydrate();
    expect(isWalkStoreHydrated()).toBe(true);
    expect(useWalkStore.getState().outbox).toEqual([]);
  });

  it("drops malformed outbox entries instead of crashing later", async () => {
    storage.set(
      OUTBOX_STORE_KEY,
      JSON.stringify({
        state: { outbox: [null, { id: "x" }, item("ok")] },
        version: 1,
      }),
    );
    await useWalkStore.persist.rehydrate();
    expect(useWalkStore.getState().outbox.map((i) => i.id)).toEqual(["ok"]);
  });
});
