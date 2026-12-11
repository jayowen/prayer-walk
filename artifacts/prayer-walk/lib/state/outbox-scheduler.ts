// Keeps the offline outbox moving while the app is open: one flush once the
// persisted queue has loaded, then a timer set to the earliest retry time so
// a backed-off walk uploads on schedule instead of waiting for the next
// app-foreground or network-change event.
import {
  isWalkStoreHydrated,
  nextOutboxAttemptAt,
  onWalkStoreHydrated,
  useWalkStore,
  type OutboxItem,
} from "@/lib/state/walk-store";

/** Shortest wait, so a burst of failures can't spin the CPU. */
export const MIN_OUTBOX_TIMER_MS = 1_000;
/** setTimeout overflows above 2^31-1 ms; re-check at least this often. */
export const MAX_OUTBOX_TIMER_MS = 30 * 60_000;

/** Delay until the next outbox flush is due, or null when nothing is waiting. */
export function outboxTimerDelay(
  outbox: OutboxItem[],
  now = Date.now(),
): number | null {
  const next = nextOutboxAttemptAt(outbox);
  if (next == null) return null;
  return Math.min(
    MAX_OUTBOX_TIMER_MS,
    Math.max(MIN_OUTBOX_TIMER_MS, next - now),
  );
}

/**
 * Runs `flush` once after hydration and whenever the earliest retry comes
 * due, until the returned stop function is called. Reschedules whenever the
 * outbox changes.
 */
export function startOutboxScheduler(
  flush: () => Promise<unknown> | void,
): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;

  const clear = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };

  const schedule = () => {
    clear();
    if (stopped || !isWalkStoreHydrated()) return;
    const delay = outboxTimerDelay(useWalkStore.getState().outbox);
    if (delay == null) return;
    timer = setTimeout(() => {
      timer = null;
      void Promise.resolve(flush()).finally(schedule);
    }, delay);
  };

  const runNow = () => {
    if (stopped) return;
    void Promise.resolve(flush()).finally(schedule);
  };

  const unsubHydration = onWalkStoreHydrated(runNow);
  if (isWalkStoreHydrated()) runNow();

  const unsubStore = useWalkStore.subscribe((s, prev) => {
    if (s.outbox !== prev.outbox) schedule();
  });

  return () => {
    stopped = true;
    clear();
    unsubHydration();
    unsubStore();
  };
}
