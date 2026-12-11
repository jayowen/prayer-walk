// The heart of the app (PRD §8.2): live walk state, GPS filtering with a
// jump anchor, segment breaks, throttled persistence, and the offline outbox.
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { createSplitPersistStorage } from '@/lib/state/split-persist-storage';
import { createWalk } from '@workspace/api-client-react';
import {
  haversineMeters,
  metersToMiles,
  JUMP_MIN_METERS,
  MAX_ACCURACY_METERS,
  MAX_WALK_SPEED_MPS,
  MIN_MOVEMENT_METERS,
} from '@/lib/geo';
import { latLngToH3 } from '@/lib/h3';
import { clampPartySize } from '@/lib/party';

export interface RoutePoint {
  lat: number;
  lng: number;
  timestamp?: number;
  accuracy?: number;
}

export interface OutboxItem {
  id: string;
  payload: WalkPayload;
  attempts: number;
  nextAttemptAt: number; // epoch ms
  lastError?: string;
  /** A server-side validation/auth error requires a user-initiated retry. */
  isPermanentFailure?: boolean;
  /** HTTP status of the last failed attempt (0 when no response). */
  lastStatus?: number;
}

export interface OutboxFlushResult {
  uploaded: number;
  queued: number;
  failed: number;
}

export interface FlushOutboxOptions {
  /**
   * Network came back or the app returned to the foreground: items whose
   * last failure was a network error (status 0) become due immediately
   * instead of waiting out their backoff.
   */
  resetBackoff?: boolean;
  /** Upload only these items (Save uploads just the new walk). */
  onlyIds?: string[];
}

export interface WalkPayload {
  clientWalkId: string;
  routeJson: string;
  h3Cells: string[];
  distanceMiles: number;
  partySize: number;
  campusId: string | null;
  neighborhood: string | null;
  reflection: string | null;
  startedAt: string;
  endedAt: string;
}

export const MAX_ROUTE_POINTS = 5000;
export const MAX_ROUTE_JSON_BYTES = 1_000_000;
export const OUTBOX_BASE_BACKOFF_MS = 30_000;
export const OUTBOX_MAX_BACKOFF_MS = 30 * 60_000;
export const PERSIST_THROTTLE_MS = 4_000;
/** An interrupted walk idle longer than this asks before resuming. */
export const STALE_WALK_MS = 2 * 60 * 60_000;
/**
 * A fix 25 m or more from the last point is credited as ordinary walking when
 * the implied speed is believable and the gap is at most this long. Locked
 * phones and dense tree cover deliver sparse fixes; they are not teleports.
 */
export const SPARSE_FIX_MAX_GAP_MS = 60_000;
/**
 * Stand-in for "never" in nextAttemptAt. JSON turns Infinity into null, so a
 * persisted Infinity came back as null after a relaunch.
 */
export const NEVER_RETRY_AT = Number.MAX_SAFE_INTEGER;
/** 4xx statuses that mean the payload itself was rejected; retrying won't help. */
const VALIDATION_STATUSES = new Set([400, 413, 422]);
/** Statuses worth retrying on the normal exponential backoff schedule. */
function isTransientStatus(status: number): boolean {
  return status === 0 || status === 408 || status === 429 || status >= 500;
}

// ---------------------------------------------------------------------------
// Throttled persistence (see split-persist-storage.ts). GPS produces an update
// every second or two; state is serialized only when a write commits, and the
// outbox only when it changed. flushWalkStorage() forces an immediate write
// before backgrounding/unmount.
// ---------------------------------------------------------------------------
export const WALK_STORE_KEY = 'prayer-walk-store';
export const OUTBOX_STORE_KEY = 'prayer-walk-outbox';
/** Bump with a matching step in migrateWalkState when the shape changes. */
export const WALK_STORE_VERSION = 1;

const persistence = createSplitPersistStorage<PersistedWalkState>({
  walkKey: WALK_STORE_KEY,
  outboxKey: OUTBOX_STORE_KEY,
  throttleMs: PERSIST_THROTTLE_MS,
});

export function flushWalkStorage(): Promise<void> {
  return persistence.flush();
}

/** Number of JSON serializations the persistence layer has done (tests). */
export function walkStorageSerializeCount(): number {
  return persistence.serializeCount();
}

// ---------------------------------------------------------------------------

interface WalkState {
  isTracking: boolean;
  isPaused: boolean;
  routePoints: RoutePoint[];
  segmentBreaks: number[]; // indexes into routePoints where a new segment starts
  h3Cells: string[];
  distanceMeters: number;
  currentLat: number | null;
  currentLng: number | null;
  partySize: number;
  startedAt: number | null;
  /** Set by endWalk(). Null while tracking, and for walks persisted by older builds. */
  endedAt: number | null;
  /** Stable clientWalkId for the current walk, so a re-save is idempotent. */
  walkId: string | null;
  /** True once the ended walk has been durably queued in the outbox. */
  walkSaved: boolean;
  activeMsBase: number; // accumulated active time from completed run intervals
  lastResumeAt: number | null; // when the current active interval began
  /** True when the member tapped Pause (not an automatic pause). */
  pausedByUser: boolean;
  /** Timestamp of the most recent accepted fix, moving or not. */
  lastFixAt: number | null;
  wasInterrupted: boolean;
  /** Unsent reflection text on the summary screen; survives an app kill. */
  reflectionDraft: string;
  outbox: OutboxItem[];
  // Jump anchor (not persisted): a suspicious fix held for confirmation.
  jumpAnchor: RoutePoint | null;

  startWalk: (partySize?: number) => void;
  addPoint: (lat: number, lng: number, accuracy?: number, timestamp?: number) => void;
  setPartySize: (n: number) => void;
  setReflectionDraft: (text: string) => void;
  /** byUser=false marks an automatic pause (e.g. location access lost). */
  pauseWalk: (byUser?: boolean) => void;
  resumeWalk: () => void;
  markSegmentBreak: () => void;
  /** `at` lets a stale interrupted walk end at its last activity, not now. */
  endWalk: (at?: number) => void;
  reset: () => void;
  /** Account deletion: wipes ALL walk data including the offline outbox. */
  purgeAllData: () => Promise<void>;
  clearInterrupted: () => void;
  buildPayload: (extras: {
    reflection?: string | null;
    campusId?: string | null;
    neighborhood?: string | null;
  }) => WalkPayload;
  /** Persists the queue before this walk can be uploaded. */
  enqueueWalk: (payload: WalkPayload) => Promise<void>;
  flushOutbox: (options?: FlushOutboxOptions) => Promise<OutboxFlushResult>;
  /**
   * Retries items that previously received an actionable server-side error.
   * `ids` limits the retry (and the upload) to those items.
   */
  retryOutbox: (ids?: string[]) => Promise<OutboxFlushResult>;
  /** Replaces the reflection on a queued walk (Retry Save after an edit). */
  updateOutboxReflection: (id: string, reflection: string | null) => Promise<void>;
  /**
   * Re-queues a permanently failed item for a background retry after the
   * maximum backoff, instead of waiting for the member to tap Retry.
   */
  deferOutboxItem: (id: string) => Promise<void>;
  /** Drops one outbox item (member chose to discard a walk that won't save). */
  removeOutboxItem: (id: string) => Promise<void>;
}

function makeId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 11);
}

/** Most recent moment the walk was known to be active (epoch ms). */
export function lastWalkActivityAt(
  s: Pick<WalkState, 'routePoints' | 'startedAt'>,
): number | null {
  const last = s.routePoints[s.routePoints.length - 1];
  const candidates = [s.startedAt, last?.timestamp].filter(
    (n): n is number => typeof n === 'number' && Number.isFinite(n),
  );
  return candidates.length > 0 ? Math.max(...candidates) : null;
}

/**
 * endedAt for the payload: the recorded End Walk time (or, for walks ended by
 * an older build, the last fix), clamped so it is never before startedAt or
 * in the future. The server rejects both.
 */
export function resolveEndedAt(
  s: Pick<WalkState, 'routePoints' | 'startedAt' | 'endedAt'>,
  now = Date.now(),
): number {
  const startedAt = s.startedAt ?? now;
  const raw = s.endedAt ?? lastWalkActivityAt(s) ?? now;
  return Math.max(Math.min(startedAt, now), Math.min(raw, now));
}

function foldActive(s: Pick<WalkState, 'activeMsBase' | 'lastResumeAt'>): number {
  return s.activeMsBase + (s.lastResumeAt ? Math.max(0, Date.now() - s.lastResumeAt) : 0);
}

/** Appends a segment break unless one already sits at this index. */
function withBreak(breaks: number[], idx: number): number[] {
  if (idx <= 0 || breaks[breaks.length - 1] === idx) return breaks;
  return [...breaks, idx];
}

/** Earliest time a non-permanent outbox item is due, or null when none is. */
export function nextOutboxAttemptAt(outbox: OutboxItem[]): number | null {
  let earliest: number | null = null;
  for (const item of outbox) {
    if (item.isPermanentFailure || !Number.isFinite(item.nextAttemptAt)) continue;
    if (earliest == null || item.nextAttemptAt < earliest) earliest = item.nextAttemptAt;
  }
  return earliest;
}

/** A walk with no GPS points has nothing to upload; it can only be discarded. */
export const selectCanSaveWalk = (s: Pick<WalkState, 'routePoints'>): boolean =>
  s.routePoints.length > 0;

/**
 * Crash recovery for a walk that was active when the app died. Credits the
 * active time up to the last moment the walk was known to be running (never
 * the time the app sat closed), then parks it paused for the Walk screen.
 * A walk the member paused on purpose stays paused and is not "interrupted".
 */
export function recoverInterruptedWalk(
  s: Pick<
    WalkState,
    | 'isTracking'
    | 'isPaused'
    | 'pausedByUser'
    | 'activeMsBase'
    | 'lastResumeAt'
    | 'lastFixAt'
    | 'routePoints'
  >,
): Pick<WalkState, 'isPaused' | 'pausedByUser' | 'activeMsBase' | 'lastResumeAt' | 'wasInterrupted'> {
  if (s.isPaused && s.pausedByUser) {
    return {
      isPaused: true,
      pausedByUser: true,
      activeMsBase: s.activeMsBase,
      lastResumeAt: null,
      wasInterrupted: false,
    };
  }
  let activeMsBase = s.activeMsBase;
  if (!s.isPaused && s.lastResumeAt != null) {
    const lastPt = s.routePoints[s.routePoints.length - 1];
    const lastSeen = Math.max(s.lastResumeAt, s.lastFixAt ?? 0, lastPt?.timestamp ?? 0);
    activeMsBase += Math.max(0, lastSeen - s.lastResumeAt);
  }
  return {
    isPaused: true,
    pausedByUser: false,
    activeMsBase,
    lastResumeAt: null,
    wasInterrupted: true,
  };
}

let flushPromise: Promise<OutboxFlushResult> | null = null;
let uploadsSuspended = false;

/**
 * Account deletion: stop outbox uploads and wait for any in-flight flush to
 * settle, so no queued walk can be uploaded during or after deletion.
 * Must be awaited BEFORE the delete-account request is sent.
 */
export async function suspendWalkUploads(): Promise<void> {
  uploadsSuspended = true;
  if (flushPromise) {
    try {
      await flushPromise;
    } catch {
      // A failed flush still means no further uploads will start.
    }
  }
}

/** Re-enables outbox uploads (e.g. when account deletion fails). */
export function resumeWalkUploads(): void {
  uploadsSuspended = false;
}

export const useWalkStore = create<WalkState>()(
  persist(
    (set, get) => ({
      isTracking: false,
      isPaused: false,
      routePoints: [],
      segmentBreaks: [],
      h3Cells: [],
      distanceMeters: 0,
      currentLat: null,
      currentLng: null,
      partySize: 1,
      startedAt: null,
      endedAt: null,
      walkId: null,
      walkSaved: false,
      activeMsBase: 0,
      lastResumeAt: null,
      pausedByUser: false,
      lastFixAt: null,
      wasInterrupted: false,
      reflectionDraft: '',
      outbox: [],
      jumpAnchor: null,

      startWalk: (partySize = 1) =>
        set({
          isTracking: true,
          isPaused: false,
          routePoints: [],
          segmentBreaks: [],
          h3Cells: [],
          distanceMeters: 0,
          partySize: clampPartySize(partySize),
          startedAt: Date.now(),
          endedAt: null,
          walkId: makeId(),
          walkSaved: false,
          activeMsBase: 0,
          lastResumeAt: Date.now(),
          pausedByUser: false,
          lastFixAt: null,
          wasInterrupted: false,
          reflectionDraft: '',
          jumpAnchor: null,
        }),

      addPoint: (lat, lng, accuracy, timestamp) => {
        const s = get();
        if (!s.isTracking || s.isPaused) return;
        if (accuracy != null && accuracy > MAX_ACCURACY_METERS) return;
        const now = Date.now();
        const ts = timestamp ?? now;
        // Stale fixes: a cached reading from before this walk (or before the
        // last resume) would draw a line to somewhere the member no longer is.
        // A fix that arrives late is kept: Android delivers locked-screen fixes
        // in batches up to a minute after they were taken. The speed and gap
        // checks below use each fix's own timestamp, so late fixes are judged
        // by when they were taken, not when they arrived.
        const activeSince = s.lastResumeAt ?? s.startedAt;
        if (activeSince != null && ts < activeSince) return;
        const pt: RoutePoint = { lat, lng, timestamp: ts, accuracy };
        const pts = s.routePoints;
        const last = pts.length > 0 ? pts[pts.length - 1] : null;
        // Out-of-order delivery (two location sources, or a batched update).
        if (last?.timestamp != null && ts < last.timestamp) return;

        const appendCell = (cells: string[], la: number, ln: number) => {
          const cell = latLngToH3(la, ln);
          return cells.includes(cell) ? cells : [...cells, cell];
        };

        if (!last) {
          set({
            routePoints: [pt],
            h3Cells: appendCell(s.h3Cells, lat, lng),
            currentLat: lat,
            currentLng: lng,
            lastFixAt: ts,
            jumpAnchor: null,
          });
          return;
        }

        const d = haversineMeters(last.lat, last.lng, lat, lng);

        // Jump anchor: a suspicious displacement is held, and only if the next
        // fix confirms it does the walk relocate there, with a segment break.
        // The blue dot follows the newest fix either way.
        if (s.jumpAnchor) {
          const anchor = s.jumpAnchor;
          const dToAnchor = haversineMeters(anchor.lat, anchor.lng, lat, lng);
          if (dToAnchor < JUMP_MIN_METERS) {
            // Confirmed relocation: break the segment, move there. No distance
            // is credited across the gap.
            set({
              routePoints: [...pts, anchor, pt],
              segmentBreaks: withBreak(s.segmentBreaks, pts.length),
              h3Cells: appendCell(appendCell(s.h3Cells, anchor.lat, anchor.lng), lat, lng),
              distanceMeters:
                s.distanceMeters + (dToAnchor >= MIN_MOVEMENT_METERS ? dToAnchor : 0),
              currentLat: lat,
              currentLng: lng,
              lastFixAt: ts,
              jumpAnchor: null,
            });
          } else if (d < JUMP_MIN_METERS) {
            // Returned near the real position: the anchor was a one-off
            // spurious fix. Drop it and treat this fix normally.
            set({ jumpAnchor: null });
            get().addPoint(lat, lng, accuracy, ts);
          } else {
            // Still far away somewhere else; the new fix becomes the anchor.
            set({ jumpAnchor: pt, currentLat: lat, currentLng: lng, lastFixAt: ts });
          }
          return;
        }

        // Stationary drift: a fix inside either reading's error radius is not
        // evidence of movement.
        const minMove = Math.max(MIN_MOVEMENT_METERS, last.accuracy ?? 0, accuracy ?? 0);
        if (d < minMove) {
          // Standing still: update the blue dot, don't accumulate jitter.
          set({ currentLat: lat, currentLng: lng, lastFixAt: ts });
          return;
        }

        const dtMs = last.timestamp != null ? ts - last.timestamp : null;
        const speed = dtMs != null && dtMs > 0 ? d / (dtMs / 1000) : null;
        const believable = speed == null || speed <= MAX_WALK_SPEED_MPS;

        if (d >= JUMP_MIN_METERS) {
          // A sparse fix at walking pace is ordinary progress. Anything else
          // (too fast, a long gap, or no usable timing) waits for confirmation.
          const sparseWalk =
            dtMs != null && dtMs > 0 && dtMs <= SPARSE_FIX_MAX_GAP_MS && believable;
          if (!sparseWalk) {
            set({ jumpAnchor: pt, currentLat: lat, currentLng: lng, lastFixAt: ts });
            return;
          }
        } else if (!believable) {
          return;
        }

        set({
          routePoints: [...pts, pt],
          h3Cells: appendCell(s.h3Cells, lat, lng),
          distanceMeters: s.distanceMeters + d,
          currentLat: lat,
          currentLng: lng,
          lastFixAt: ts,
        });
      },

      setPartySize: (n) => set({ partySize: clampPartySize(n) }),

      setReflectionDraft: (text) => set({ reflectionDraft: text }),

      pauseWalk: (byUser = true) => {
        const s = get();
        if (!s.isTracking || s.isPaused) return;
        set({
          isPaused: true,
          pausedByUser: byUser,
          activeMsBase: foldActive(s),
          lastResumeAt: null,
          segmentBreaks: withBreak(s.segmentBreaks, s.routePoints.length),
          jumpAnchor: null,
        });
      },

      resumeWalk: () => {
        const s = get();
        if (!s.isTracking || !s.isPaused) return;
        set({
          isPaused: false,
          pausedByUser: false,
          lastResumeAt: Date.now(),
          segmentBreaks: withBreak(s.segmentBreaks, s.routePoints.length),
          jumpAnchor: null,
        });
      },

      markSegmentBreak: () => {
        const s = get();
        if (!s.isTracking) return;
        const next = withBreak(s.segmentBreaks, s.routePoints.length);
        if (next === s.segmentBreaks) return;
        set({ segmentBreaks: next, jumpAnchor: null });
      },

      endWalk: (at) => {
        const s = get();
        if (!s.isTracking) return;
        const now = Date.now();
        const startedAt = s.startedAt ?? now;
        const endedAt = Math.max(startedAt, Math.min(at ?? now, now));
        set({
          isTracking: false,
          isPaused: false,
          pausedByUser: false,
          endedAt,
          activeMsBase: foldActive(s),
          lastResumeAt: null,
          jumpAnchor: null,
        });
      },

      reset: () =>
        set({
          isTracking: false,
          isPaused: false,
          routePoints: [],
          segmentBreaks: [],
          h3Cells: [],
          distanceMeters: 0,
          currentLat: null,
          currentLng: null,
          partySize: 1,
          startedAt: null,
          endedAt: null,
          walkId: null,
          walkSaved: false,
          activeMsBase: 0,
          lastResumeAt: null,
          pausedByUser: false,
          lastFixAt: null,
          wasInterrupted: false,
          reflectionDraft: '',
          jumpAnchor: null,
        }),

      clearInterrupted: () => set({ wasInterrupted: false }),

      purgeAllData: async () => {
        // Used on account deletion. Unlike reset(), this also drops the
        // offline outbox (queued walks contain GPS routes and reflections)
        // and erases the persisted copy so nothing can be re-uploaded under
        // a new device identity.
        // 1. Discard any pending throttled write (and wait out one already
        //    in flight) so it can't resurrect state.
        await persistence.discardPending();
        // 2. Clear in-memory state, including the outbox.
        get().reset();
        set({ outbox: [] });
        // 3. Remove the persisted store from disk. clearStorage also drops
        //    the throttled write the set() above scheduled.
        try {
          await useWalkStore.persist.clearStorage();
        } catch {
          // Best effort: the state above is already empty either way.
        }
      },

      buildPayload: (extras) => {
        const s = get();
        // Decimate to MAX_ROUTE_POINTS, then keep halving until the serialised
        // routeJson fits the server limit. A long walk must never fail to save
        // because it was too detailed.
        let pts = s.routePoints;
        if (pts.length > MAX_ROUTE_POINTS) {
          const step = Math.ceil(pts.length / MAX_ROUTE_POINTS);
          pts = pts.filter((_, i) => i % step === 0 || i === s.routePoints.length - 1);
        }
        let routeJson = JSON.stringify(pts);
        while (routeJson.length > MAX_ROUTE_JSON_BYTES && pts.length > 2) {
          pts = pts.filter((_, i) => i % 2 === 0 || i === pts.length - 1);
          routeJson = JSON.stringify(pts);
        }
        const now = Date.now();
        return {
          clientWalkId: s.walkId ?? makeId(),
          routeJson,
          h3Cells: s.h3Cells.slice(0, 5000),
          distanceMiles: Math.round(metersToMiles(s.distanceMeters) * 10000) / 10000,
          partySize: s.partySize,
          campusId: extras.campusId ?? null,
          neighborhood: extras.neighborhood ?? null,
          reflection: extras.reflection ?? null,
          startedAt: new Date(s.startedAt ?? now).toISOString(),
          endedAt: new Date(resolveEndedAt(s, now)).toISOString(),
        };
      },

      enqueueWalk: async (payload) => {
        set((s) => {
          const walkSaved = s.walkSaved || payload.clientWalkId === s.walkId;
          if (s.outbox.some((item) => item.id === payload.clientWalkId)) {
            return { walkSaved };
          }
          return {
            walkSaved,
            outbox: [
              ...s.outbox,
              { id: payload.clientWalkId, payload, attempts: 0, nextAttemptAt: 0 },
            ],
          };
        });
        // A process kill immediately after tapping Save must still leave the
        // item on disk; never begin an upload until this write has completed.
        await flushWalkStorage();
      },

      flushOutbox: async (options = {}) => {
        if (options.resetBackoff) {
          // Applied before joining an in-flight flush: its next round picks
          // these items up because they have not been attempted yet.
          const now = Date.now();
          if (
            get().outbox.some(
              (i) => !i.isPermanentFailure && i.lastStatus === 0 && i.nextAttemptAt > now,
            )
          ) {
            set((s) => ({
              outbox: s.outbox.map((i) =>
                !i.isPermanentFailure && i.lastStatus === 0 && i.nextAttemptAt > now
                  ? { ...i, nextAttemptAt: 0 }
                  : i,
              ),
            }));
          }
        }
        if (flushPromise) return flushPromise;
        const only = options.onlyIds ? new Set(options.onlyIds) : null;
        const summarize = (): OutboxFlushResult => {
          const items = get().outbox;
          return {
            uploaded: 0,
            queued: items.filter((item) => !item.isPermanentFailure).length,
            failed: items.filter((item) => item.isPermanentFailure).length,
          };
        };
        if (uploadsSuspended) return summarize();
        const run = (async () => {
          // Queue writes are throttled during a walk, so make the latest
          // outbox state durable before any network side effect.
          await flushWalkStorage();
          let uploaded = 0;
          // Each item is attempted at most once per flush. Items that become
          // due while an upload is in flight (a walk saved meanwhile) are
          // picked up by the next round instead of waiting for a new trigger.
          const attempted = new Set<string>();
          const takeDue = () => {
            const now = Date.now();
            return get().outbox.filter(
              (i) =>
                !i.isPermanentFailure &&
                i.nextAttemptAt <= now &&
                !attempted.has(i.id) &&
                (only == null || only.has(i.id)),
            );
          };
          for (let due = takeDue(); due.length > 0 && !uploadsSuspended; due = takeDue()) {
            for (const item of due) {
              if (uploadsSuspended) break;
              attempted.add(item.id);
              if (!get().outbox.some((i) => i.id === item.id)) continue;
              try {
                await createWalk(item.payload);
                set((s) => ({ outbox: s.outbox.filter((i) => i.id !== item.id) }));
                uploaded++;
              } catch (err: unknown) {
                const status =
                  err && typeof err === 'object' && 'status' in err
                    ? Number((err as { status: unknown }).status) || 0
                    : 0;
                const attempts = item.attempts + 1;
                if (VALIDATION_STATUSES.has(status)) {
                  // The server rejected the payload itself. Do not silently
                  // discard it: it stays on-device until the member acts.
                  set((s) => ({
                    outbox: s.outbox.map((i) =>
                      i.id === item.id
                        ? {
                            ...i,
                            attempts,
                            nextAttemptAt: NEVER_RETRY_AT,
                            isPermanentFailure: true,
                            lastStatus: status,
                            lastError:
                              err instanceof Error
                                ? err.message
                                : "The server couldn't save this walk.",
                          }
                        : i,
                    ),
                  }));
                } else {
                  // Network errors, timeouts and 5xx back off exponentially.
                  // Other 4xx (auth, missing campus, etc.) may clear up on
                  // their own, so they retry quietly at the maximum backoff.
                  const backoff = isTransientStatus(status)
                    ? Math.min(OUTBOX_BASE_BACKOFF_MS * 2 ** (attempts - 1), OUTBOX_MAX_BACKOFF_MS)
                    : OUTBOX_MAX_BACKOFF_MS;
                  set((s) => ({
                    outbox: s.outbox.map((i) =>
                      i.id === item.id
                        ? {
                            ...i,
                            attempts,
                            nextAttemptAt: Date.now() + backoff,
                            isPermanentFailure: false,
                            lastStatus: status,
                            lastError: err instanceof Error ? err.message : 'unknown',
                          }
                        : i,
                    ),
                  }));
                }
              }
            }
          }
          await flushWalkStorage();
          const remaining = get().outbox;
          return {
            uploaded,
            queued: remaining.filter((item) => !item.isPermanentFailure).length,
            failed: remaining.filter((item) => item.isPermanentFailure).length,
          };
        })();
        flushPromise = run;
        try {
          await run;
        } finally {
          flushPromise = null;
        }
        return run;
      },

      retryOutbox: async (ids) => {
        const only = ids ? new Set(ids) : null;
        set((s) => ({
          outbox: s.outbox.map((item) =>
            item.isPermanentFailure || (only?.has(item.id) ?? false)
              ? {
                  ...item,
                  isPermanentFailure: false,
                  nextAttemptAt: 0,
                  lastError: undefined,
                }
              : item,
          ),
        }));
        await flushWalkStorage();
        return get().flushOutbox(ids ? { onlyIds: ids } : undefined);
      },

      updateOutboxReflection: async (id, reflection) => {
        const item = get().outbox.find((i) => i.id === id);
        if (!item || item.payload.reflection === reflection) return;
        set((s) => ({
          outbox: s.outbox.map((i) =>
            i.id === id ? { ...i, payload: { ...i.payload, reflection } } : i,
          ),
        }));
        await flushWalkStorage();
      },

      deferOutboxItem: async (id) => {
        set((s) => ({
          outbox: s.outbox.map((item) =>
            item.id === id
              ? {
                  ...item,
                  isPermanentFailure: false,
                  nextAttemptAt: Date.now() + OUTBOX_MAX_BACKOFF_MS,
                }
              : item,
          ),
        }));
        await flushWalkStorage();
      },

      removeOutboxItem: async (id) => {
        set((s) => ({ outbox: s.outbox.filter((item) => item.id !== id) }));
        await flushWalkStorage();
      },
    }),
    {
      name: WALK_STORE_KEY,
      version: WALK_STORE_VERSION,
      storage: persistence.storage,
      partialize: (s): PersistedWalkState => ({
        isTracking: s.isTracking,
        isPaused: s.isPaused,
        routePoints: s.routePoints,
        segmentBreaks: s.segmentBreaks,
        h3Cells: s.h3Cells,
        distanceMeters: s.distanceMeters,
        partySize: s.partySize,
        startedAt: s.startedAt,
        endedAt: s.endedAt,
        walkId: s.walkId,
        walkSaved: s.walkSaved,
        activeMsBase: s.activeMsBase,
        lastResumeAt: s.lastResumeAt,
        pausedByUser: s.pausedByUser,
        lastFixAt: s.lastFixAt,
        reflectionDraft: s.reflectionDraft,
        outbox: s.outbox,
      }),
      migrate: (persisted, version) => migrateWalkState(persisted, version),
      onRehydrateStorage: () => (state, error) => {
        if (error || !state) {
          if (error) startEmptyAfterHydrationError();
          return;
        }
        try {
          repairRehydratedState(state);
        } catch {
          startEmptyAfterHydrationError();
        }
      },
    },
  ),
);

/** Fields written to disk. The outbox goes to its own key (OUTBOX_STORE_KEY). */
export type PersistedWalkState = Pick<
  WalkState,
  | 'isTracking'
  | 'isPaused'
  | 'routePoints'
  | 'segmentBreaks'
  | 'h3Cells'
  | 'distanceMeters'
  | 'partySize'
  | 'startedAt'
  | 'endedAt'
  | 'walkId'
  | 'walkSaved'
  | 'activeMsBase'
  | 'lastResumeAt'
  | 'pausedByUser'
  | 'lastFixAt'
  | 'reflectionDraft'
  | 'outbox'
>;

/**
 * Upgrades persisted state from an older version. Version 0 is every build
 * before versioning (same shape, outbox inside the walk key; the storage
 * adapter already reads that). Unknown or newer versions keep only the outbox
 * so a downgrade never loses queued walks.
 */
export function migrateWalkState(persisted: unknown, version: number): PersistedWalkState {
  const state = (persisted && typeof persisted === 'object' ? persisted : {}) as Partial<PersistedWalkState>;
  if (version <= WALK_STORE_VERSION) {
    return state as PersistedWalkState;
  }
  return { outbox: Array.isArray(state.outbox) ? state.outbox : [] } as PersistedWalkState;
}

/** Fills fields older builds never wrote and recovers a walk cut off mid-way. */
function repairRehydratedState(state: WalkState): void {
  // Older builds persisted none of these.
  state.endedAt ??= null;
  state.walkId ??= null;
  state.walkSaved ??= false;
  state.lastResumeAt ??= null;
  state.pausedByUser ??= false;
  state.lastFixAt ??= null;
  if (typeof state.reflectionDraft !== 'string') state.reflectionDraft = '';
  if (!Array.isArray(state.routePoints)) state.routePoints = [];
  if (!Array.isArray(state.segmentBreaks)) state.segmentBreaks = [];
  if (!Array.isArray(state.h3Cells)) state.h3Cells = [];
  // JSON stores Infinity as null. Repair those so a permanent failure
  // never looks due and a retryable item is never stuck forever.
  state.outbox = (Array.isArray(state.outbox) ? state.outbox : [])
    .filter((item) => item && typeof item === 'object' && item.payload && item.id)
    .map((item) =>
      Number.isFinite(item.nextAttemptAt)
        ? item
        : { ...item, nextAttemptAt: item.isPermanentFailure ? NEVER_RETRY_AT : 0 },
    );
  if (state.isTracking) {
    // The app was killed mid-walk. Credit the active time up to the
    // last fix, then resume paused so time while the app was closed
    // isn't counted. A walk the member paused stays paused.
    Object.assign(state, recoverInterruptedWalk(state));
  } else {
    state.isPaused = false;
    state.lastResumeAt = null;
    state.pausedByUser = false;
  }
}

let hydrationFailed = false;
const hydrationFallbackListeners = new Set<() => void>();

/**
 * Persisted data that can't be loaded must not leave every screen waiting on
 * hydration forever. Start with no walk (keeping any outbox items that look
 * intact) and report hydration as finished.
 */
function startEmptyAfterHydrationError(): void {
  const current = useWalkStore.getState();
  const outbox = Array.isArray(current.outbox)
    ? current.outbox.filter((item) => item && typeof item === 'object' && item.payload && item.id)
    : [];
  try {
    current.reset();
    useWalkStore.setState({ outbox });
  } catch {
    // Still mark hydrated below; the in-memory defaults remain.
  }
  hydrationFailed = true;
  for (const listener of [...hydrationFallbackListeners]) listener();
}

export const selectHasActiveWalk = (s: WalkState): boolean => s.isTracking;

/**
 * An ended walk that was never queued (e.g. the app was killed on the summary
 * screen). Starting a new walk would overwrite it, so route to the summary.
 * startedAt (not endedAt) keeps this working for walks ended by older builds.
 */
export const selectHasUnsavedEndedWalk = (s: WalkState): boolean =>
  !s.isTracking && s.startedAt != null && s.routePoints.length > 0 && !s.walkSaved;

/** An interrupted walk idle for more than STALE_WALK_MS. */
export const selectIsStaleInterruptedWalk = (s: WalkState, now = Date.now()): boolean => {
  if (!s.isTracking || !s.wasInterrupted) return false;
  const lastActive = lastWalkActivityAt(s);
  return lastActive != null && now - lastActive > STALE_WALK_MS;
};

/** True when a failed save is a payload rejection that a retry can't fix. */
export const isValidationFailure = (item: OutboxItem | undefined): boolean =>
  !!item?.isPermanentFailure && VALIDATION_STATUSES.has(item.lastStatus ?? 0);
export const selectActiveMs = (s: WalkState): number =>
  s.activeMsBase +
  (s.isTracking && !s.isPaused && s.lastResumeAt ? Date.now() - s.lastResumeAt : 0);

export function isWalkStoreHydrated(): boolean {
  return hydrationFailed || useWalkStore.persist.hasHydrated();
}

/**
 * Calls `listener` each time the persisted walk finishes loading (or fails
 * to load and starts empty). Returns an unsubscribe function.
 */
export function onWalkStoreHydrated(listener: () => void): () => void {
  hydrationFallbackListeners.add(listener);
  const unsub = useWalkStore.persist.onFinishHydration(() => listener());
  return () => {
    hydrationFallbackListeners.delete(listener);
    unsub();
  };
}

/** Resolves once the persisted walk has been loaded from storage. */
export function waitForWalkStoreHydration(): Promise<void> {
  if (isWalkStoreHydrated()) return Promise.resolve();
  return new Promise((resolve) => {
    const unsub = onWalkStoreHydrated(() => {
      unsub();
      resolve();
    });
  });
}
