// Walk location updates that keep recording while the phone is locked.
//
// Uses expo-location's startLocationUpdatesAsync with an expo-task-manager
// task, under the When In Use permission only. iOS keeps delivering updates
// after the screen locks because the walk was started in the foreground and
// UIBackgroundModes includes "location" (the blue status-bar pill shows while
// it runs). Android runs it as a foreground service with a notification.
//
// The task MUST be defined at module top level, so app/_layout.tsx imports
// this file. Updates are stopped whenever no walk is actively recording.
import { PermissionsAndroid, Platform } from "react-native";
import * as Location from "expo-location";
import * as TaskManager from "expo-task-manager";
import { churchConfig } from "@workspace/church-config";
import {
  useWalkStore,
  waitForWalkStoreHydration,
} from "@/lib/state/walk-store";
import {
  applyLocationBatch,
  type LocationFix,
} from "@/lib/location/apply-locations";
import {
  createGpsQualityTracker,
  isAccuracyAcceptable,
  isTransientLocationError,
  PRECISE_LOCATION_OFF_MESSAGE,
  WEAK_GPS_MESSAGE,
  type GpsQuality,
} from "@/lib/location/gps-quality";

export const WALK_LOCATION_TASK = "prayer-walk-location-updates";

export type WalkLocationMode = "task" | "watch";

/**
 * ok is true only once a fix has passed the accuracy filter. `quality` says
 * why fixes are being rejected: 'approximate' means Precise Location looks
 * off, 'weak' a poor signal. An ok:false status without quality is a
 * failure to get location at all.
 */
export interface WalkLocationStatus {
  ok: boolean;
  message?: string;
  quality?: GpsQuality;
}
type StatusListener = (status: WalkLocationStatus) => void;
const statusListeners = new Set<StatusListener>();
let lastStatus: WalkLocationStatus | null = null;
const gpsQuality = createGpsQualityTracker();

/**
 * Lets the Walk screen show (and clear) GPS banners. A new listener gets the
 * latest status right away, so a remounted screen doesn't lose a banner.
 */
export function subscribeWalkLocationStatus(
  listener: StatusListener,
): () => void {
  statusListeners.add(listener);
  if (lastStatus) listener(lastStatus);
  return () => {
    statusListeners.delete(listener);
  };
}

function emitStatus(status: WalkLocationStatus) {
  // Fixes arrive every second; only tell screens when something changed.
  if (
    lastStatus &&
    lastStatus.ok === status.ok &&
    lastStatus.quality === status.quality &&
    lastStatus.message === status.message
  ) {
    return;
  }
  lastStatus = status;
  for (const listener of statusListeners) listener(status);
}

function feed(locations: readonly LocationFix[] | null | undefined) {
  if (!locations || locations.length === 0) return;
  applyLocationBatch(locations, useWalkStore.getState().addPoint);
  let accepted = false;
  for (const loc of locations) {
    if (!loc?.coords) continue;
    gpsQuality.observe(loc.coords.accuracy);
    if (isAccuracyAcceptable(loc.coords.accuracy)) accepted = true;
  }
  const { quality } = gpsQuality.snapshot();
  if (accepted) {
    emitStatus({ ok: true, quality: "good" });
  } else if (quality === "approximate") {
    emitStatus({ ok: false, quality, message: PRECISE_LOCATION_OFF_MESSAGE });
  } else if (quality === "weak") {
    emitStatus({ ok: false, quality, message: WEAK_GPS_MESSAGE });
  }
}

const taskSupported = Platform.OS === "ios" || Platform.OS === "android";

if (taskSupported && !TaskManager.isTaskDefined(WALK_LOCATION_TASK)) {
  TaskManager.defineTask<{ locations?: Location.LocationObject[] }>(
    WALK_LOCATION_TASK,
    async ({ data, error }) => {
      if (error) {
        // iOS "location unknown" while it is still getting a fix: updates
        // keep coming, so this is not a failure.
        if (isTransientLocationError(error)) return;
        emitStatus({
          ok: false,
          message: "Failed to access GPS. Please check location settings.",
        });
        return;
      }
      // A delivery can arrive before the persisted walk has loaded.
      await waitForWalkStoreHydration();
      feed(data?.locations);
    },
  );
}

const TASK_OPTIONS: Location.LocationTaskOptions = {
  accuracy: Location.Accuracy.BestForNavigation,
  timeInterval: 1000,
  distanceInterval: 5,
  activityType: Location.ActivityType.Fitness,
  pausesUpdatesAutomatically: false,
  showsBackgroundLocationIndicator: true,
  foregroundService: {
    notificationTitle: "Prayer walk in progress",
    notificationBody: "Recording your route until you end the walk.",
    notificationColor: churchConfig.brand.accent,
    killServiceOnDestroy: true,
  },
};

let mode: WalkLocationMode | null = null;
let watchSubscription: Location.LocationSubscription | null = null;
// Bumped by every start/stop so a slow start that loses a race to a stop
// cleans up after itself instead of leaving updates running.
let generation = 0;

async function stopTaskIfRunning(): Promise<void> {
  if (!taskSupported) return;
  try {
    if (await Location.hasStartedLocationUpdatesAsync(WALK_LOCATION_TASK)) {
      await Location.stopLocationUpdatesAsync(WALK_LOCATION_TASK);
    }
  } catch {
    // Not registered, or TaskManager unavailable: nothing to stop.
  }
}

function removeWatch() {
  watchSubscription?.remove();
  watchSubscription = null;
}

/**
 * Starts walk location updates. Assumes When In Use permission is granted.
 * Prefers the background-capable task; falls back to a foreground watcher
 * where the task is unavailable (web, Expo Go). Throws if neither starts.
 */
/**
 * Android 13+ hides the "walk is recording" notification unless the app may
 * post notifications. Ask once at walk start; the walk records either way.
 */
async function requestWalkNotificationPermission(): Promise<void> {
  if (Platform.OS !== "android" || Number(Platform.Version) < 33) return;
  try {
    const perm = PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS;
    if (await PermissionsAndroid.check(perm)) return;
    await PermissionsAndroid.request(perm);
  } catch {
    // Never block a walk on this.
  }
}

export async function startWalkLocationUpdates(): Promise<WalkLocationMode> {
  const myGeneration = ++generation;
  removeWatch();
  // Fresh start: banners wait for the new run's fixes.
  gpsQuality.reset();
  lastStatus = null;
  if (taskSupported) {
    await requestWalkNotificationPermission();
    try {
      await Location.startLocationUpdatesAsync(
        WALK_LOCATION_TASK,
        TASK_OPTIONS,
      );
      if (myGeneration !== generation) {
        await stopTaskIfRunning();
        throw new Error("Location updates were stopped while starting.");
      }
      mode = "task";
      return mode;
    } catch (err) {
      if (myGeneration !== generation) throw err;
      // Fall through to the foreground watcher.
    }
  }
  const subscription = await Location.watchPositionAsync(
    {
      accuracy: Location.Accuracy.BestForNavigation,
      timeInterval: 1000,
      distanceInterval: 5,
    },
    (loc) => feed([loc]),
  );
  if (myGeneration !== generation) {
    subscription.remove();
    throw new Error("Location updates were stopped while starting.");
  }
  watchSubscription = subscription;
  mode = "watch";
  return mode;
}

/** Stops every walk location source. Safe to call when nothing is running. */
export async function stopWalkLocationUpdates(): Promise<void> {
  generation++;
  mode = null;
  removeWatch();
  await stopTaskIfRunning();
}

/** 'watch' means updates stop while the app is in the background. */
export function getWalkLocationMode(): WalkLocationMode | null {
  return mode;
}

/** True when updates are believed to be running. */
export async function areWalkLocationUpdatesRunning(): Promise<boolean> {
  if (mode === "watch") return watchSubscription != null;
  if (!taskSupported) return false;
  try {
    return await Location.hasStartedLocationUpdatesAsync(WALK_LOCATION_TASK);
  } catch {
    return false;
  }
}

const isRecording = (s: { isTracking: boolean; isPaused: boolean }) =>
  s.isTracking && !s.isPaused;

/**
 * Relaunch cleanup: iOS keeps a registered task across launches. If no walk
 * is actively recording, make sure nothing is collecting location.
 */
export async function stopWalkLocationUpdatesIfIdle(): Promise<void> {
  await waitForWalkStoreHydration();
  if (!isRecording(useWalkStore.getState())) await stopWalkLocationUpdates();
}

// Pause, End, Discard, reset and account deletion all leave the recording
// state; stop updates on that transition no matter which screen caused it.
useWalkStore.subscribe((s, prev) => {
  if (isRecording(prev) && !isRecording(s)) void stopWalkLocationUpdates();
});
