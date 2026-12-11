// Multi-step walk actions shared by the Home screen. Kept out of components
// so they can be unit tested.
import {
  lastWalkActivityAt,
  selectCanSaveWalk,
  useWalkStore,
} from '@/lib/state/walk-store';

/**
 * Ends the walk in progress. An interrupted or paused walk ends at its last
 * recorded activity, so hours the app sat closed are not reported as part of
 * the walk. Returns false when no walk was in progress.
 */
export function endWalkInProgress(): boolean {
  const s = useWalkStore.getState();
  if (!s.isTracking) return false;
  const endAt = s.wasInterrupted || s.isPaused ? lastWalkActivityAt(s) ?? undefined : undefined;
  s.clearInterrupted();
  s.endWalk(endAt);
  return true;
}

/**
 * "End it and start new": ends the old walk and queues it for upload (with
 * any reflection draft) so it is never lost, then clears it so a new walk can
 * start. A walk with no GPS points has nothing to save and is dropped.
 * Throws if the queue can't be written to the device; the old walk is then
 * left ended and unsaved, and the summary screen can still save it.
 */
export async function endWalkAndQueue(campusId: string | null | undefined): Promise<'queued' | 'empty'> {
  endWalkInProgress();
  const s = useWalkStore.getState();
  if (s.startedAt == null || s.walkSaved) {
    s.reset();
    return 'empty';
  }
  if (!selectCanSaveWalk(s)) {
    s.reset();
    return 'empty';
  }
  const payload = s.buildPayload({
    reflection: s.reflectionDraft.trim() || null,
    campusId: campusId ?? null,
  });
  await s.enqueueWalk(payload);
  useWalkStore.getState().reset();
  void useWalkStore
    .getState()
    .flushOutbox({ onlyIds: [payload.clientWalkId] })
    .catch(() => {});
  return 'queued';
}

/** Save never keeps the member waiting longer than this for the upload. */
export const SAVE_UPLOAD_TIMEOUT_MS = 25_000;

export type QueuedWalkOutcome = 'uploaded' | 'queued' | 'failed';

/**
 * Uploads one queued walk (the one just saved), not the whole outbox, and
 * stops waiting after `timeoutMs`. The upload keeps going in the background;
 * the walk stays queued until it lands. `retry` first clears an earlier
 * failure so a rejected walk is attempted again.
 */
export async function uploadQueuedWalk(
  id: string,
  { retry = false, timeoutMs = SAVE_UPLOAD_TIMEOUT_MS }: { retry?: boolean; timeoutMs?: number } = {},
): Promise<QueuedWalkOutcome> {
  const store = useWalkStore.getState();
  const run = retry ? store.retryOutbox([id]) : store.flushOutbox({ onlyIds: [id] });
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    await Promise.race([
      run.then(
        () => undefined,
        () => undefined,
      ),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
  const item = useWalkStore.getState().outbox.find((i) => i.id === id);
  if (!item) return 'uploaded';
  return item.isPermanentFailure ? 'failed' : 'queued';
}
