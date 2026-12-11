import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const storage = new Map<string, string>();
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (k: string) => storage.get(k) ?? null,
    setItem: async (k: string, v: string) => void storage.set(k, v),
    removeItem: async (k: string) => void storage.delete(k),
  },
}));
const createWalk = vi.fn();
vi.mock('@workspace/api-client-react', () => ({
  createWalk: (...args: unknown[]) => createWalk(...args),
}));

const { useWalkStore } = await import('../walk-store');
const { endWalkAndQueue, endWalkInProgress, uploadQueuedWalk } = await import('../walk-actions');

const T0 = new Date('2026-10-08T15:00:00Z').getTime();

function interruptedWalk() {
  useWalkStore.setState({
    isTracking: true,
    isPaused: true,
    wasInterrupted: true,
    startedAt: T0 - 40 * 60_000,
    lastResumeAt: null,
    walkId: 'old-walk',
    walkSaved: false,
    routePoints: [
      { lat: 39.03, lng: -94.65, timestamp: T0 - 40 * 60_000 },
      { lat: 39.031, lng: -94.65, timestamp: T0 - 30 * 60_000 },
    ],
    h3Cells: ['h2_1_1'],
    distanceMeters: 110,
    reflectionDraft: 'Draft words',
  });
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(T0);
  createWalk.mockReset();
  createWalk.mockResolvedValue({});
  await useWalkStore.getState().purgeAllData();
  storage.clear();
});
afterEach(() => vi.useRealTimers());

describe('endWalkInProgress', () => {
  it('ends an interrupted walk at its last activity, not now', () => {
    interruptedWalk();
    expect(endWalkInProgress()).toBe(true);
    const s = useWalkStore.getState();
    expect(s.isTracking).toBe(false);
    expect(s.endedAt).toBe(T0 - 30 * 60_000);
    expect(s.wasInterrupted).toBe(false);
  });

  it('does nothing without a walk', () => {
    expect(endWalkInProgress()).toBe(false);
  });
});

describe('endWalkAndQueue', () => {
  it('queues the old walk with its reflection draft and clears it', async () => {
    interruptedWalk();
    let release!: () => void;
    createWalk.mockImplementationOnce(() => new Promise<void>((r) => (release = r)));
    expect(await endWalkAndQueue('campus-1')).toBe('queued');
    const s = useWalkStore.getState();
    expect(s.isTracking).toBe(false);
    expect(s.startedAt).toBeNull();
    expect(s.outbox).toHaveLength(1);
    expect(s.outbox[0].payload).toMatchObject({
      clientWalkId: 'old-walk',
      campusId: 'campus-1',
      reflection: 'Draft words',
    });
    await vi.waitFor(() => expect(createWalk).toHaveBeenCalledTimes(1));
    release();
    await vi.waitFor(() => expect(useWalkStore.getState().outbox).toHaveLength(0));
  });

  it('drops a walk with no GPS points', async () => {
    interruptedWalk();
    useWalkStore.setState({ routePoints: [] });
    expect(await endWalkAndQueue(null)).toBe('empty');
    expect(useWalkStore.getState().outbox).toHaveLength(0);
    expect(useWalkStore.getState().startedAt).toBeNull();
  });
});

describe('uploadQueuedWalk', () => {
  function payload(id: string) {
    return {
      clientWalkId: id,
      routeJson: '[]',
      h3Cells: [],
      distanceMiles: 0.1,
      partySize: 1,
      campusId: null,
      neighborhood: null,
      reflection: null,
      startedAt: new Date(T0).toISOString(),
      endedAt: new Date(T0).toISOString(),
    };
  }

  it('uploads only the saved walk', async () => {
    await useWalkStore.getState().enqueueWalk(payload('older'));
    await useWalkStore.getState().enqueueWalk(payload('mine'));
    expect(await uploadQueuedWalk('mine')).toBe('uploaded');
    expect(createWalk).toHaveBeenCalledTimes(1);
    expect(useWalkStore.getState().outbox.map((i) => i.id)).toEqual(['older']);
  });

  it('stops waiting after the timeout and reports the walk as queued', async () => {
    vi.useRealTimers();
    let release!: () => void;
    createWalk.mockImplementationOnce(() => new Promise<void>((r) => (release = r)));
    await useWalkStore.getState().enqueueWalk(payload('slow'));
    expect(await uploadQueuedWalk('slow', { timeoutMs: 20 })).toBe('queued');
    release();
    await vi.waitFor(() => expect(useWalkStore.getState().outbox).toHaveLength(0));
  });

  it('reports a rejected walk as failed', async () => {
    createWalk.mockRejectedValueOnce(Object.assign(new Error('bad'), { status: 422 }));
    await useWalkStore.getState().enqueueWalk(payload('bad'));
    expect(await uploadQueuedWalk('bad')).toBe('failed');
  });
});
