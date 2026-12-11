// Account-deletion data-retention tests (App Store Guideline 5.1.1(v)).
//
// Verifies that deleting an account cannot leave or re-upload personal data:
// 1. purgeAllData() drops the offline outbox (queued walks hold GPS routes
//    and reflections) and erases the persisted store.
// 2. suspendWalkUploads() waits for an in-flight outbox upload and prevents
//    any further queued walk from uploading — even if flushOutbox is
//    triggered again by retry handlers after deletion.
import { describe, it, expect, vi, beforeEach } from 'vitest';

// ---- mocks ----------------------------------------------------------------
const storage = new Map<string, string>();
const setItemMock = vi.fn(async (key: string, value: string) => {
  storage.set(key, value);
});
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (k: string) => storage.get(k) ?? null,
    setItem: (...args: [string, string]) => setItemMock(...args),
    removeItem: async (k: string) => void storage.delete(k),
  },
}));

const createWalkMock = vi.fn();
vi.mock('@workspace/api-client-react', () => ({
  createWalk: (...args: unknown[]) => createWalkMock(...args),
}));

const {
  useWalkStore,
  suspendWalkUploads,
  resumeWalkUploads,
  flushWalkStorage,
  NEVER_RETRY_AT,
} = await import('../walk-store');

function makePayload(id: string) {
  return {
    clientWalkId: id,
    routeJson: JSON.stringify([{ lat: 39.0, lng: -94.6 }]),
    h3Cells: ['h2_1_2'],
    distanceMiles: 1,
    partySize: 1,
    campusId: null,
    neighborhood: null,
    reflection: 'private reflection',
    startedAt: new Date().toISOString(),
    endedAt: new Date().toISOString(),
  };
}

beforeEach(async () => {
  resumeWalkUploads();
  createWalkMock.mockReset();
  setItemMock.mockReset();
  setItemMock.mockImplementation(async (key: string, value: string) => {
    storage.set(key, value);
  });
  await useWalkStore.getState().purgeAllData();
  storage.clear();
});

describe('purgeAllData', () => {
  it('empties the outbox and erases the persisted store', async () => {
    useWalkStore.getState().enqueueWalk(makePayload('w1'));
    await flushWalkStorage();
    expect(useWalkStore.getState().outbox).toHaveLength(1);

    await useWalkStore.getState().purgeAllData();

    expect(useWalkStore.getState().outbox).toHaveLength(0);
    // Nothing on disk that could resurrect the queued walk.
    expect(storage.get('prayer-walk-store')).toBeUndefined();
    // A throttled write must not restore state afterwards.
    await flushWalkStorage();
    expect(storage.get('prayer-walk-store')).toBeUndefined();
  });
});

describe('suspendWalkUploads', () => {
  it('prevents queued walks from uploading after suspension', async () => {
    useWalkStore.getState().enqueueWalk(makePayload('w2'));
    await suspendWalkUploads();
    await useWalkStore.getState().flushOutbox();
    expect(createWalkMock).not.toHaveBeenCalled();
  });

  it('waits for an in-flight upload before resolving, and blocks the rest of the queue', async () => {
    let releaseFirst!: () => void;
    createWalkMock.mockImplementationOnce(
      () => new Promise<void>((resolve) => { releaseFirst = resolve; }),
    );

    useWalkStore.getState().enqueueWalk(makePayload('w3'));
    useWalkStore.getState().enqueueWalk(makePayload('w4'));

    const flush = useWalkStore.getState().flushOutbox(); // starts uploading w3
    // The uploader now waits for AsyncStorage confirmation before attempting
    // the network request, so allow that durable-write gate to complete.
    await new Promise((resolve) => setTimeout(resolve, 0));

    let suspended = false;
    const suspend = suspendWalkUploads().then(() => { suspended = true; });
    await Promise.resolve();
    expect(suspended).toBe(false); // still waiting on the in-flight upload

    releaseFirst();
    await flush;
    await suspend;
    expect(suspended).toBe(true);

    // Only the already-in-flight walk was sent; w4 was blocked.
    expect(createWalkMock).toHaveBeenCalledTimes(1);

    // Retry triggers firing after deletion must be no-ops.
    await useWalkStore.getState().flushOutbox();
    expect(createWalkMock).toHaveBeenCalledTimes(1);
  });
});

describe('durable outbox failures', () => {
  it('does not upload when the outbox cannot be persisted locally', async () => {
    setItemMock.mockRejectedValueOnce(new Error('storage full'));

    await expect(useWalkStore.getState().enqueueWalk(makePayload('storage-failure'))).rejects.toThrow('storage full');

    expect(createWalkMock).not.toHaveBeenCalled();
    expect(useWalkStore.getState().outbox).toHaveLength(1);
  });

  it('retains a permanently rejected walk for an explicit retry', async () => {
    createWalkMock.mockRejectedValueOnce({ status: 400, message: 'invalid walk' });
    await useWalkStore.getState().enqueueWalk(makePayload('rejected-walk'));

    await useWalkStore.getState().flushOutbox();

    const rejected = useWalkStore.getState().outbox.find((item) => item.id === 'rejected-walk');
    expect(rejected?.isPermanentFailure).toBe(true);
    expect(rejected?.nextAttemptAt).toBe(NEVER_RETRY_AT);
    expect(Number.isFinite(rejected?.nextAttemptAt)).toBe(true);

    createWalkMock.mockResolvedValueOnce(undefined);
    await useWalkStore.getState().retryOutbox();
    expect(useWalkStore.getState().outbox).toHaveLength(0);
  });
});
