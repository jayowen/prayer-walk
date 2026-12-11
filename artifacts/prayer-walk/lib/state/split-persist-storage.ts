// Throttled AsyncStorage adapter for the walk store, with the offline outbox
// kept under its own key.
//
// GPS produces a store update every second or two. The default zustand JSON
// storage stringifies the whole state on every update, even when the write is
// later throttled away. This adapter keeps only a reference to the newest
// state and serializes it when a throttled write actually commits. The outbox
// (which can hold several full routes) lives under a separate key and is only
// rewritten when it changed, so a GPS fix never re-serializes queued walks.
//
// Older builds stored everything, outbox included, under the walk key.
// getItem still reads that shape, so testers keep their queued walks.
import AsyncStorage from "@react-native-async-storage/async-storage";
import type { PersistStorage, StorageValue } from "zustand/middleware";

export interface SplitStorageOptions {
  /** Key for everything except the outbox (also the legacy combined key). */
  walkKey: string;
  outboxKey: string;
  throttleMs: number;
}

export interface SplitStorageController<S extends { outbox?: unknown }> {
  storage: PersistStorage<S>;
  /** Writes any pending state now and resolves once it is on disk. */
  flush: () => Promise<void>;
  /** Drops any pending write and waits out one already in flight. */
  discardPending: () => Promise<void>;
  /** Serializations performed so far (for tests). */
  serializeCount: () => number;
}

function toStorageError(error: unknown): Error {
  return error instanceof Error
    ? error
    : new Error("Unable to save walk data on this device.");
}

/** Parses one stored entry. Corrupt JSON reads as missing, never throws. */
async function readEntry(
  key: string,
): Promise<{ state?: Record<string, unknown>; version?: number } | null> {
  try {
    const raw = await AsyncStorage.getItem(key);
    if (raw == null) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    return parsed as { state?: Record<string, unknown>; version?: number };
  } catch {
    return null;
  }
}

export function createSplitPersistStorage<S extends { outbox?: unknown }>(
  options: SplitStorageOptions,
): SplitStorageController<S> {
  const { walkKey, outboxKey, throttleMs } = options;
  let pending: StorageValue<S> | null = null;
  let lastWriteAt = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inFlight: Promise<void> | null = null;
  let lastError: Error | null = null;
  // The outbox array last written to disk. Zustand state is immutable, so an
  // unchanged reference means the stored copy is current.
  let committedOutbox: unknown = undefined;
  let serializations = 0;

  const clearTimer = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };

  const commit = (): Promise<void> => {
    if (inFlight) return inFlight;
    if (!pending)
      return lastError ? Promise.reject(lastError) : Promise.resolve();
    const value = pending;
    pending = null;
    lastWriteAt = Date.now();
    const { outbox, ...rest } = value.state as S & { outbox?: unknown };
    const operation = (async () => {
      // Outbox first: if the app dies between the two writes, the walk key
      // may still hold a legacy outbox copy, and the outbox key wins on read.
      if (outbox !== committedOutbox) {
        serializations++;
        await AsyncStorage.setItem(
          outboxKey,
          JSON.stringify({
            state: { outbox: outbox ?? [] },
            version: value.version,
          }),
        );
        committedOutbox = outbox;
      }
      serializations++;
      await AsyncStorage.setItem(
        walkKey,
        JSON.stringify({ state: rest, version: value.version }),
      );
    })()
      .then(() => {
        lastError = null;
      })
      .catch((error: unknown) => {
        // Keep the newest failed value queued. Tracking may continue, but an
        // explicit save must surface this failure instead of uploading first.
        if (!pending) pending = value;
        lastError = toStorageError(error);
        throw lastError;
      });
    inFlight = operation;
    const settle = () => {
      if (inFlight === operation) inFlight = null;
    };
    void operation.then(settle, settle);
    return operation;
  };

  const flush = async (): Promise<void> => {
    clearTimer();
    // A write can already be in flight while a newer state is pending. Drain
    // both in order so callers know their latest outbox entry is durable.
    while (inFlight || pending) {
      await (inFlight ?? commit());
    }
    if (lastError) throw lastError;
  };

  const discardPending = async (): Promise<void> => {
    clearTimer();
    pending = null;
    // A started AsyncStorage write cannot be cancelled; let it settle so it
    // cannot resurrect data removed after this resolves.
    if (inFlight) {
      try {
        await inFlight;
      } catch {
        // Discarded either way.
      }
    }
    clearTimer();
    pending = null;
    lastError = null;
  };

  const storage: PersistStorage<S> = {
    getItem: async (): Promise<StorageValue<S> | null> => {
      // Never throws: a read failure must not leave hydration hanging.
      const walk = await readEntry(walkKey);
      const queue = await readEntry(outboxKey);
      if (!walk && !queue) return null;
      const state: Record<string, unknown> = { ...(walk?.state ?? {}) };
      if (queue?.state && Array.isArray(queue.state.outbox)) {
        state.outbox = queue.state.outbox;
      } else if (!Array.isArray(state.outbox)) {
        delete state.outbox;
      }
      // Whatever was read, the next commit rewrites the outbox key.
      committedOutbox = undefined;
      const version =
        typeof walk?.version === "number"
          ? walk.version
          : typeof queue?.version === "number"
            ? queue.version
            : 0;
      return { state: state as unknown as S, version };
    },
    setItem: (_name, value) => {
      pending = value;
      // Clamp so a clock set backwards can't schedule a near-infinite timer.
      const elapsed = Math.max(0, Date.now() - lastWriteAt);
      if (elapsed >= throttleMs) {
        void commit().catch(() => {
          // The failed value remains queued. Explicit save/flush paths
          // receive the error and can guide the member.
        });
      } else if (!timer) {
        timer = setTimeout(() => {
          timer = null;
          void commit().catch(() => {
            // See immediate-write branch above.
          });
        }, throttleMs - elapsed);
      }
    },
    removeItem: async () => {
      await discardPending();
      committedOutbox = undefined;
      await AsyncStorage.removeItem(outboxKey);
      await AsyncStorage.removeItem(walkKey);
    },
  };

  return {
    storage,
    flush,
    discardPending,
    serializeCount: () => serializations,
  };
}
