import React, { useEffect, useState, useRef, useMemo } from 'react';
import { ANDROID_DARK_MAP_STYLE } from '@/lib/map-style';
import { StyleSheet, View, AppState, Platform, Pressable, type LayoutChangeEvent } from 'react-native';
import { useRouter } from 'expo-router';
import MapView, { Polyline, Polygon, type Region } from '@/components/map';
import * as Location from 'expo-location';
import * as Haptics from 'expo-haptics';
import * as Linking from 'expo-linking';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useShallow } from 'zustand/react/shallow';
import { useGetCurrentUser } from '@workspace/api-client-react';
import {
  useWalkStore,
  isWalkStoreHydrated,
  flushWalkStorage,
  lastWalkActivityAt,
  selectHasUnsavedEndedWalk,
  selectIsStaleInterruptedWalk,
} from '@/lib/state/walk-store';
import { useColors } from '@/hooks/useColors';
import { withAlpha } from '@/constants/colors';
import { Text } from '@/components/Text';
import { Sheet } from '@/components/Sheet';
import { Button } from '@/components/Button';
import { Modal } from '@/components/Modal';
import { Feather } from '@expo/vector-icons';
import { distanceUnitLabel, metersToDisplay } from '@/lib/units';
import { describeParty, PARTY_PRESETS, clampPartySize } from '@/lib/party';
import { h3ToCoordinates } from '@/lib/h3';
import { DEFAULT_MAP_CENTER, getCampusCoordinate } from '@/constants/campuses';
import { splitRouteSegments } from '@/lib/map-region';
import {
  areWalkLocationUpdatesRunning,
  getWalkLocationMode,
  startWalkLocationUpdates,
  stopWalkLocationUpdates,
  stopWalkLocationUpdatesIfIdle,
  subscribeWalkLocationStatus,
  type WalkLocationMode,
} from '@/lib/location/walk-location-task';
import { PRECISE_LOCATION_OFF_MESSAGE, WEAK_GPS_MESSAGE } from '@/lib/location/gps-quality';

function PartySizeSheet({
  visible,
  mode,
  initialSize,
  onConfirm,
  onCancel,
}: {
  visible: boolean;
  mode: 'start' | 'edit';
  initialSize: number;
  onConfirm: (size: number) => void;
  onCancel: () => void;
}) {
  const colors = useColors();
  const [size, setSize] = useState(initialSize);

  useEffect(() => {
    if (visible) setSize(initialSize);
  }, [visible, initialSize]);

  const handleChange = (newSize: number) => {
    const clamped = clampPartySize(newSize);
    setSize(clamped);
    Haptics.selectionAsync().catch(() => {});
  };

  return (
    <Sheet visible={visible} onClose={onCancel}>
      <View style={styles.sheetContent}>
        <Text variant="h2" style={{ marginBottom: 8 }}>
          {mode === 'start' ? "Who's walking?" : "Change group size"}
        </Text>
        <Text variant="bodySm" color="muted" style={{ marginBottom: 32 }}>
          Count everyone praying with you, including yourself.
        </Text>

        <View style={styles.stepperContainer}>
          <Button
            variant="secondary"
            size="icon"
            onPress={() => handleChange(size - 1)}
            disabled={size <= 1}
            style={{ borderRadius: colors.radius.full }}
            accessibilityLabel="Decrease party size"
          >
            <Feather name="minus" size={24} color={colors.foreground} />
          </Button>
          <Text variant="h1" style={styles.stepperValue}>{size}</Text>
          <Button
            variant="secondary"
            size="icon"
            onPress={() => handleChange(size + 1)}
            disabled={size >= 100}
            style={{ borderRadius: colors.radius.full }}
            accessibilityLabel="Increase party size"
          >
            <Feather name="plus" size={24} color={colors.foreground} />
          </Button>
        </View>

        <View style={styles.presets}>
          {PARTY_PRESETS.map((p) => (
            <Pressable
              key={p}
              onPress={() => handleChange(p)}
              style={[
                styles.presetChip,
                { backgroundColor: size === p ? colors.accent : colors.secondary, borderRadius: colors.radius.full }
              ]}
              accessibilityRole="button"
              accessibilityLabel={`Set size to ${p}`}
            >
              <Text variant="bodySm" weight="medium" style={{ color: size === p ? colors.primaryForeground : colors.foreground }}>
                {p === 1 ? 'Just me' : p}
              </Text>
            </Pressable>
          ))}
        </View>

        <Text variant="body" color="muted" style={{ textAlign: 'center', marginBottom: 24 }}>
          {describeParty(size)}
        </Text>

        <Button
          label={mode === 'start' ? "Start Walking" : "Save"}
          onPress={() => onConfirm(size)}
          size="lg"
          testID="party-size-confirm"
        />
      </View>
    </Sheet>
  );
}

// iOS can't present a second RN Modal while another is still animating out,
// so wait for the sheet/modal dismiss animation before showing the next one.
const MODAL_DISMISS_DELAY_MS = 350;
const RESUMED_BANNER_MS = 5000;
// Zoom level for the map before the first GPS fix.
const START_DELTA = 0.01;
const WALK_DELTA = 0.005;
// Close button row height below the safe-area inset (top: 12 + 44 tall).
const TOP_BAR_CLEARANCE = 56;
// Keeps the three-across stats from wrapping at the largest text sizes.
const STAT_MAX_FONT_SCALE = 1.4;
const GPS_ERROR_MESSAGE = 'Failed to access GPS. Please check location settings.';

function formatTime(ms: number) {
  const totalSeconds = Math.floor(ms / 1000);
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export default function WalkScreen() {
  const colors = useColors();
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const [hydrated, setHydrated] = useState(isWalkStoreHydrated());
  useEffect(() => {
    if (!hydrated) {
      const interval = setInterval(() => {
        if (isWalkStoreHydrated()) {
          setHydrated(true);
          clearInterval(interval);
        }
      }, 50);
      return () => clearInterval(interval);
    }
  }, [hydrated]);

  const mapRef = useRef<MapView>(null);
  const { data: user } = useGetCurrentUser();
  const campusId = user?.campusId;
  // Heights used to keep the member's position in the open strip of map
  // between the top bar and the stats card, not hidden behind the card.
  const [mapHeight, setMapHeight] = useState(0);
  const [panelHeight, setPanelHeight] = useState(0);
  const watcherRequestRef = useRef(0);
  const pendingStartSizeRef = useRef<number | null>(null);
  // Mirrors showPartySheet for callbacks created in earlier renders.
  const partySheetOpenRef = useRef(false);
  const modalTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Select only what this screen renders, so unrelated store writes (the
  // outbox, persistence bookkeeping) don't re-render the map.
  const {
    isTracking,
    isPaused,
    routePoints,
    segmentBreaks,
    h3Cells,
    distanceMeters,
    currentLat,
    currentLng,
    partySize,
    activeMsBase,
  } = useWalkStore(
    useShallow((s) => ({
      isTracking: s.isTracking,
      isPaused: s.isPaused,
      routePoints: s.routePoints,
      segmentBreaks: s.segmentBreaks,
      h3Cells: s.h3Cells,
      distanceMeters: s.distanceMeters,
      currentLat: s.currentLat,
      currentLng: s.currentLng,
      partySize: s.partySize,
      activeMsBase: s.activeMsBase,
    })),
  );
  const {
    startWalk,
    setPartySize,
    pauseWalk,
    resumeWalk,
    markSegmentBreak,
    endWalk,
    reset,
    clearInterrupted,
  } = useWalkStore(
    useShallow((s) => ({
      startWalk: s.startWalk,
      setPartySize: s.setPartySize,
      pauseWalk: s.pauseWalk,
      resumeWalk: s.resumeWalk,
      markSegmentBreak: s.markSegmentBreak,
      endWalk: s.endWalk,
      reset: s.reset,
      clearInterrupted: s.clearInterrupted,
    })),
  );

  // The timer only shows whole seconds; ticking once a second avoids
  // re-rendering the map on every animation frame.
  const [activeMs, setActiveMs] = useState(activeMsBase);
  useEffect(() => {
    const tick = () => {
      const s = useWalkStore.getState();
      setActiveMs(s.activeMsBase + (s.isTracking && !s.isPaused && s.lastResumeAt ? Date.now() - s.lastResumeAt : 0));
    };
    tick();
    if (!(isTracking && !isPaused)) return;
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [isTracking, isPaused]);

  const [showPartySheet, setShowPartySheet] = useState(false);
  const [partyMode, setPartyMode] = useState<'start' | 'edit'>('start');
  const [showLocPermModal, setShowLocPermModal] = useState(false);
  const [locPermCanAskAgain, setLocPermCanAskAgain] = useState(true);
  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false);
  const [showEndConfirm, setShowEndConfirm] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);
  // Fixes are arriving but too inaccurate to record (see gps-quality.ts).
  const [gpsQuality, setGpsQuality] = useState<'approximate' | 'weak' | null>(null);
  // 'watch' means no background task: recording stops when the app leaves
  // the foreground, so the screen must not promise locked recording.
  const [locationMode, setLocationMode] = useState<WalkLocationMode | null>(null);
  // Android "Approximate" permission: block the walk until it is precise.
  const [showPreciseModal, setShowPreciseModal] = useState(false);
  const [showResumedBanner, setShowResumedBanner] = useState(false);
  const [showStaleWalkModal, setShowStaleWalkModal] = useState(false);

  useEffect(() => {
    partySheetOpenRef.current = showPartySheet;
  }, [showPartySheet]);

  useEffect(() => () => {
    if (modalTimerRef.current) clearTimeout(modalTimerRef.current);
  }, []);

  // GPS errors from the location task (which also runs while locked).
  useEffect(
    () =>
      subscribeWalkLocationStatus(({ ok, message, quality }) => {
        if (ok) {
          setGpsError(null);
          setGpsQuality(null);
        } else if (quality === 'approximate' || quality === 'weak') {
          setGpsError(null);
          setGpsQuality(quality);
        } else {
          setGpsQuality(null);
          setGpsError(message ?? GPS_ERROR_MESSAGE);
        }
      }),
    [],
  );

  useEffect(() => {
    if (!showResumedBanner) return;
    const timer = setTimeout(() => setShowResumedBanner(false), RESUMED_BANNER_MS);
    return () => clearTimeout(timer);
  }, [showResumedBanner]);

  const afterModalDismiss = (fn: () => void) => {
    if (modalTimerRef.current) clearTimeout(modalTimerRef.current);
    modalTimerRef.current = setTimeout(() => {
      modalTimerRef.current = null;
      fn();
    }, MODAL_DISMISS_DELAY_MS);
  };

  const resumeInterruptedWalk = async () => {
    if (!(await ensureLocationPermission())) return;
    // clearInterrupted() hides the store flag immediately, so the banner
    // reads from local state instead. Resume before starting updates so the
    // first fix isn't dropped as older than the resume.
    clearInterrupted();
    resumeWalk();
    markSegmentBreak();
    setShowResumedBanner(true);
    await startUpdates();
  };

  // Initialization
  useEffect(() => {
    if (!hydrated) return;
    const restoreTracker = async () => {
      const s = useWalkStore.getState();
      if (s.isTracking) {
        if (s.wasInterrupted) {
          if (selectIsStaleInterruptedWalk(s)) {
            // Hours have passed; the member may have forgotten this walk.
            setShowStaleWalkModal(true);
            return;
          }
          await resumeInterruptedWalk();
        } else if (!s.isPaused) {
          // Screen remounted mid-walk; make sure updates are running. A walk
          // the member paused stays paused until they tap Resume.
          if (await ensureLocationPermission()) await startUpdates();
        }
      } else if (selectHasUnsavedEndedWalk(s)) {
        // The app was killed on the summary screen. Starting a new walk would
        // overwrite this one, so send the member back to save or discard it.
        router.replace('/walk-summary');
      } else {
        setPartyMode('start');
        setShowPartySheet(true);
      }
    };
    void restoreTracker();
  }, [hydrated]); // Only on mount/hydrate

  const handleResumeStaleWalk = () => {
    setShowStaleWalkModal(false);
    // resumeInterruptedWalk may need to show the location modal.
    afterModalDismiss(() => void resumeInterruptedWalk());
  };

  const handleEndStaleWalk = () => {
    setShowStaleWalkModal(false);
    const s = useWalkStore.getState();
    clearInterrupted();
    // End at the last recorded activity, not now, so the hours the app sat
    // closed aren't reported as part of the walk.
    endWalk(lastWalkActivityAt(s) ?? undefined);
    router.replace('/walk-summary');
  };

  // AppState management. Recording continues while the phone is locked or
  // another app is in front; the walk only pauses when the member taps Pause.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      const s = useWalkStore.getState();
      if (nextState === 'active') {
        if (!(s.isTracking && !s.isPaused)) return;
        void areWalkLocationUpdatesRunning().then((running) => {
          if (running && getWalkLocationMode() === 'task') return;
          // The foreground-only fallback (or updates that died) left a gap.
          // Never bridge it with a straight line.
          useWalkStore.getState().markSegmentBreak();
          void startUpdates();
        });
      } else if (nextState === 'background') {
        useWalkStore.getState().flushOutbox().catch(() => {});
        flushWalkStorage().catch(() => {
          // The failed write stays queued; Save surfaces storage errors.
        });
      }
    });
    return () => {
      sub.remove();
      // Leaving the screen mid-walk keeps recording; otherwise nothing runs.
      void stopWalkLocationUpdatesIfIdle();
    };
  }, []);

  /**
   * Android can grant "Approximate" location only. Those fixes are hundreds
   * of metres off and are all dropped, so a walk would record nothing.
   * iOS has no equivalent check here; the GPS quality banner covers it.
   */
  const checkPreciseLocation = (perm: Location.LocationPermissionResponse): boolean => {
    if (Platform.OS !== 'android' || perm.android?.accuracy !== 'coarse') return true;
    const activeWalk = useWalkStore.getState();
    if (activeWalk.isTracking && !activeWalk.isPaused) activeWalk.pauseWalk(false);
    if (partySheetOpenRef.current) {
      partySheetOpenRef.current = false;
      setShowPartySheet(false);
      afterModalDismiss(() => setShowPreciseModal(true));
    } else {
      setShowPreciseModal(true);
    }
    return false;
  };

  /** Asks for When In Use access if needed. Never starts updates itself. */
  const ensureLocationPermission = async (): Promise<boolean> => {
    try {
      const current = await Location.getForegroundPermissionsAsync();
      if (current.status === 'granted') return checkPreciseLocation(current);
      const requested = await Location.requestForegroundPermissionsAsync();
      const { status: reqStatus, canAskAgain: reqCan } = requested;
      if (reqStatus === 'granted') return checkPreciseLocation(requested);
      // Never leave a timer running when access was denied. A recovered
      // walk remains paused and can resume after permission is fixed.
      const activeWalk = useWalkStore.getState();
      if (activeWalk.isTracking && !activeWalk.isPaused) activeWalk.pauseWalk(false);
      setLocPermCanAskAgain(reqCan);
      if (partySheetOpenRef.current) {
        // Close the party sheet first; pendingStartSizeRef keeps the size
        // so Allow Location can still start the walk.
        partySheetOpenRef.current = false;
        setShowPartySheet(false);
        afterModalDismiss(() => setShowLocPermModal(true));
      } else {
        setShowLocPermModal(true);
      }
      return false;
    } catch {
      setGpsError(GPS_ERROR_MESSAGE);
      return false;
    }
  };

  /** Starts location updates for the walk that is already recording. */
  const startUpdates = async (): Promise<boolean> => {
    const requestId = ++watcherRequestRef.current;
    try {
      const mode = await startWalkLocationUpdates();
      if (requestId !== watcherRequestRef.current) return false;
      setLocationMode(mode);
      setGpsError(null);
      setGpsQuality(null);
      return true;
    } catch {
      // A stop that raced this start is not a GPS failure.
      if (requestId === watcherRequestRef.current) setGpsError(GPS_ERROR_MESSAGE);
      return false;
    }
  };

  const stopWatcher = () => {
    watcherRequestRef.current += 1;
    void stopWalkLocationUpdates();
  };

  const handleStartWalk = async (size: number) => {
    // Permission must be granted before a stateful walk begins. Otherwise a
    // denied prompt used to leave a phantom active walk on the device.
    pendingStartSizeRef.current = size;
    if (!(await ensureLocationPermission())) return;
    startWalk(size);
    pendingStartSizeRef.current = null;
    setShowPartySheet(false);
    // Start after startWalk so the very first fix is recorded.
    await startUpdates();
  };

  const handleEditParty = (size: number) => {
    setPartySize(size);
    setShowPartySheet(false);
  };

  const handlePauseToggle = async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    if (isPaused) {
      if (!(await ensureLocationPermission())) return;
      resumeWalk();
      await startUpdates();
    } else {
      pauseWalk();
      stopWatcher();
      setGpsQuality(null);
    }
  };

  const handleEndWalk = () => {
    setShowEndConfirm(true);
  };

  const confirmEndWalk = () => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    endWalk();
    stopWatcher();
    setShowEndConfirm(false);
    router.replace('/walk-summary');
  };

  const handleDiscard = () => {
    reset();
    stopWatcher();
    setShowDiscardConfirm(false);
    router.back();
  };

  // Shift the map center south so the member lands in the middle of the
  // visible strip above the stats card instead of the middle of the screen.
  const centerLatitudeFor = (latitude: number, latitudeDelta: number) => {
    if (!mapHeight || !panelHeight) return latitude;
    const visibleTop = insets.top + TOP_BAR_CLEARANCE;
    const visibleBottom = mapHeight - panelHeight;
    if (visibleBottom <= visibleTop) return latitude;
    const offsetPx = mapHeight / 2 - (visibleTop + visibleBottom) / 2;
    return latitude - (offsetPx / mapHeight) * latitudeDelta;
  };

  const recenter = () => {
    if (currentLat && currentLng && mapRef.current) {
      mapRef.current.animateToRegion({
        latitude: centerLatitudeFor(currentLat, WALK_DELTA),
        longitude: currentLng,
        latitudeDelta: WALK_DELTA,
        longitudeDelta: WALK_DELTA,
      }, 1000);
    }
  };

  // Where the map opens before the first GPS fix: a recovered walk's last
  // point, else the member's campus, else the church's default map center. The map only
  // mounts after hydration and reads initialRegion once, on mount.
  const initialRegion = useMemo<Region>(() => {
    const s = useWalkStore.getState();
    const start =
      s.currentLat && s.currentLng
        ? { latitude: s.currentLat, longitude: s.currentLng }
        : getCampusCoordinate(campusId) ?? DEFAULT_MAP_CENTER;
    return { ...start, latitudeDelta: START_DELTA, longitudeDelta: START_DELTA };
  }, [hydrated]); // Only once the store has hydrated

  // The first accepted GPS fix can take a while, so jump to the last known
  // position when location is already allowed. Never asks for permission;
  // ensureLocationPermission owns that prompt. The campus fallback covers a user record
  // that loads after the map mounts.
  const initialCenterDone = useRef(false);
  useEffect(() => {
    if (!hydrated || initialCenterDone.current) return;
    if (useWalkStore.getState().currentLat) {
      initialCenterDone.current = true;
      return;
    }
    let cancelled = false;
    const centerOn = (latitude: number, longitude: number) => {
      // A real fix arrived first; the periodic recenter handles it.
      if (cancelled || useWalkStore.getState().currentLat) return;
      try {
        mapRef.current?.animateToRegion?.(
          { latitude, longitude, latitudeDelta: START_DELTA, longitudeDelta: START_DELTA },
          600
        );
      } catch {
        // web stub has no imperative API; keep the initial region
      }
    };
    (async () => {
      try {
        const { status } = await Location.getForegroundPermissionsAsync();
        if (status === Location.PermissionStatus.GRANTED) {
          const loc = await Location.getLastKnownPositionAsync();
          if (loc) {
            initialCenterDone.current = true;
            centerOn(loc.coords.latitude, loc.coords.longitude);
            return;
          }
        }
      } catch {
        // fall through to campus fallback
      }
      const campus = getCampusCoordinate(campusId);
      if (campus) {
        initialCenterDone.current = true;
        centerOn(campus.latitude, campus.longitude);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [hydrated, campusId]);

  // Re-center periodically
  const lastRecenter = useRef(0);
  useEffect(() => {
    if (currentLat && currentLng && !isPaused) {
      const now = Date.now();
      if (now - lastRecenter.current > 5000) {
        lastRecenter.current = now;
        recenter();
      }
    }
  }, [currentLat, currentLng, isPaused]);

  // Once the stats card has been measured, re-run the centering so the first
  // fix isn't left behind the card until the next 5 s tick.
  useEffect(() => {
    if (panelHeight && mapHeight) recenter();
  }, [panelHeight, mapHeight]);

  // Derived map data
  const segments = useMemo(
    () => splitRouteSegments(routePoints, segmentBreaks),
    [routePoints, segmentBreaks],
  );

  const hexPolygons = useMemo(() => {
    return h3Cells.map((id) => ({
      id,
      coords: h3ToCoordinates(id),
    }));
  }, [h3Cells]);

  if (!hydrated) {
    return <View style={[styles.container, { backgroundColor: colors.background }]} />;
  }

  return (
    <View
      style={[styles.container, { backgroundColor: colors.background }]}
      onLayout={(e: LayoutChangeEvent) => setMapHeight(e.nativeEvent.layout.height)}
    >
      <MapView
        ref={mapRef}
        style={StyleSheet.absoluteFillObject}
        initialRegion={initialRegion}
        mapType={Platform.OS === 'ios' ? 'mutedStandard' : 'standard'}
        customMapStyle={Platform.OS === 'android' ? ANDROID_DARK_MAP_STYLE : undefined}
        userInterfaceStyle="dark"
        showsUserLocation
        showsMyLocationButton={false}
        showsCompass={false}
      >
        {hexPolygons.map((p) => (
          <Polygon
            key={p.id}
            coordinates={p.coords}
            fillColor={withAlpha(colors.accent, 0.3)}
            strokeColor={withAlpha(colors.accent, 0.6)}
            strokeWidth={1}
          />
        ))}
        {segments.map((seg, idx) => (
          <Polyline
            key={idx}
            coordinates={seg}
            strokeColor={colors.accent}
            strokeWidth={4}
          />
        ))}
      </MapView>

      {isTracking ? (
        <>
      <View style={[styles.topBar, { top: insets.top + 12 }]} pointerEvents="box-none">
        <Button
          variant="secondary"
          size="icon"
          onPress={() => setShowDiscardConfirm(true)}
          style={{ borderRadius: colors.radius.full }}
          accessibilityLabel="Close walk"
        >
          <Feather name="x" size={20} color={colors.foreground} />
        </Button>

        <View style={[styles.statusPill, { backgroundColor: colors.card }]}>
          <View style={[styles.statusDot, { backgroundColor: isPaused ? colors.mutedForeground : colors.accent }]} />
          <Text variant="caption" weight="bold">
            {isPaused ? 'PAUSED' : 'WALKING'}
          </Text>
        </View>

        <View style={{ width: 44 }} />
      </View>

      {gpsError && (
        <View style={[styles.gpsError, { backgroundColor: colors.destructive, top: insets.top + 68 }]}>
          <Feather name="alert-triangle" size={16} color={colors.destructiveForeground} />
          <Text variant="bodySm" style={{ color: colors.destructiveForeground }}>{gpsError}</Text>
          <Pressable onPress={() => void startUpdates()} accessibilityRole="button" accessibilityLabel="Retry GPS">
            <Text variant="bodySm" weight="bold" style={{ color: colors.destructiveForeground }}>RETRY</Text>
          </Pressable>
        </View>
      )}

      {!gpsError && gpsQuality === 'approximate' ? (
        <View
          style={[styles.gpsError, { backgroundColor: colors.destructive, top: insets.top + 68 }]}
          accessibilityLiveRegion="polite"
          testID="precise-location-banner"
        >
          <Feather name="map-pin" size={16} color={colors.destructiveForeground} />
          <Text variant="bodySm" style={{ color: colors.destructiveForeground, flex: 1 }}>
            {PRECISE_LOCATION_OFF_MESSAGE}
          </Text>
          <Pressable
            onPress={() => { Linking.openSettings().catch(() => {}); }}
            accessibilityRole="button"
            accessibilityLabel="Open Settings"
          >
            <Text variant="bodySm" weight="bold" style={{ color: colors.destructiveForeground }}>OPEN SETTINGS</Text>
          </Pressable>
        </View>
      ) : null}

      {!gpsError && gpsQuality === 'weak' ? (
        <View
          style={[styles.banner, { backgroundColor: colors.secondary, top: insets.top + 68 }]}
          accessibilityLiveRegion="polite"
          testID="weak-gps-note"
        >
          <Text variant="caption" color="muted">{WEAK_GPS_MESSAGE}</Text>
        </View>
      ) : null}

      {showResumedBanner && !gpsError && !gpsQuality && (
        <View style={[styles.banner, { backgroundColor: colors.secondary, top: insets.top + 68 }]}>
          <Text variant="caption" color="muted">Walk resumed. Time while the app was closed wasn't counted.</Text>
        </View>
      )}

      <View
        style={[styles.bottomPanel, { paddingBottom: insets.bottom + 16 }]}
        pointerEvents="box-none"
        onLayout={(e: LayoutChangeEvent) => setPanelHeight(e.nativeEvent.layout.height)}
      >
        <Pressable
          style={[styles.recenterBtn, { backgroundColor: colors.card }]}
          onPress={recenter}
          accessibilityRole="button"
          accessibilityLabel="Recenter map"
        >
          <Feather name="navigation" size={20} color={colors.foreground} />
        </Pressable>

        <View style={[styles.panelCard, { backgroundColor: colors.card, borderRadius: colors.radius.sheet }]}>
          <View style={styles.statsRow}>
            <View style={styles.statBox}>
              <Text variant="h1" maxFontSizeMultiplier={STAT_MAX_FONT_SCALE}>{formatTime(activeMs)}</Text>
              <Text variant="caption" color="muted" maxFontSizeMultiplier={STAT_MAX_FONT_SCALE}>Time</Text>
            </View>
            <View style={styles.statBox}>
              <Text variant="h1" maxFontSizeMultiplier={STAT_MAX_FONT_SCALE}>{metersToDisplay(distanceMeters).toFixed(2)}</Text>
              <Text variant="caption" color="muted" maxFontSizeMultiplier={STAT_MAX_FONT_SCALE}>{distanceUnitLabel()}</Text>
            </View>
            <View style={styles.statBox}>
              <Text variant="h1" maxFontSizeMultiplier={STAT_MAX_FONT_SCALE}>{h3Cells.length}</Text>
              <Text variant="caption" color="muted" maxFontSizeMultiplier={STAT_MAX_FONT_SCALE}>Areas</Text>
            </View>
          </View>

          <Pressable
            style={({ pressed }) => [styles.partyPill, { backgroundColor: colors.secondary, borderRadius: colors.radius.full }, pressed && { opacity: 0.8 }]}
            onPress={() => { setPartyMode('edit'); setShowPartySheet(true); }}
            accessibilityRole="button"
            accessibilityLabel="Edit party size"
          >
            <Text variant="bodySm" weight="medium">{describeParty(partySize)}</Text>
            <Text variant="bodySm" weight="bold" color="accentLight">CHANGE</Text>
          </Pressable>

          <Text variant="caption" color="muted" style={{ textAlign: 'center', marginBottom: 16 }}>
            {locationMode === 'watch'
              ? 'Keep the app open to record. Recording stops if you lock your phone or switch apps.'
              : 'Your walk keeps recording when your phone is locked. Tap Pause or End Walk when you stop.'}
          </Text>

          <Button
            variant="secondary"
            label="Prayer Prompts"
            onPress={() => router.push('/walk-prompts')}
            style={{ marginBottom: 16, backgroundColor: colors.background }}
          />

          <View style={styles.actionsRow}>
            <Button
              variant={isPaused ? "primary" : "secondary"}
              onPress={handlePauseToggle}
              style={{ flex: 1 }}
              testID="pause-walk-button"
            >
              <Feather name={isPaused ? "play" : "pause"} size={20} color={isPaused ? colors.primaryForeground : colors.foreground} style={{ marginRight: 8 }} />
              <Text weight="semibold" style={{ color: isPaused ? colors.primaryForeground : colors.foreground }}>
                {isPaused ? "Resume" : "Pause"}
              </Text>
            </Button>
            <Button
              variant="outline"
              label="End Walk"
              onPress={handleEndWalk}
              style={{ flex: 1, borderColor: colors.accent }}
              labelStyle={{ color: colors.accentText }}
              testID="end-walk-button"
            />
          </View>
        </View>
      </View>
        </>
      ) : null}

      <PartySizeSheet
        visible={showPartySheet}
        mode={partyMode}
        initialSize={partySize}
        onConfirm={partyMode === 'start' ? handleStartWalk : handleEditParty}
        onCancel={() => {
          if (partyMode === 'start') router.back();
          else setShowPartySheet(false);
        }}
      />

      {/* Discard Confirm */}
      <Modal visible={showDiscardConfirm} onClose={() => setShowDiscardConfirm(false)}>
        <Text variant="h2" style={{ marginBottom: 12 }}>Discard Walk?</Text>
        <Text variant="body" color="muted" style={{ marginBottom: 24 }}>
          This deletes everything you've tracked on this walk. This can't be undone.
        </Text>
        <View style={{ gap: 12 }}>
          <Button variant="outline" label="Discard Walk" onPress={handleDiscard} labelStyle={{ color: colors.accentText }} />
          <Button variant="primary" label="Keep Walking" onPress={() => setShowDiscardConfirm(false)} />
        </View>
      </Modal>

      {/* End Confirm */}
      <Modal visible={showEndConfirm} onClose={() => setShowEndConfirm(false)}>
        <Text variant="h2" style={{ marginBottom: 12 }}>End Walk?</Text>
        <Text variant="body" color="muted" style={{ marginBottom: 24 }}>
          Finish this prayer walk and review your summary?
        </Text>
        <View style={{ gap: 12 }}>
          <Button variant="primary" label="End Walk" onPress={confirmEndWalk} />
          <Button variant="secondary" label="Keep Walking" onPress={() => setShowEndConfirm(false)} />
        </View>
      </Modal>

      {/* Stale interrupted walk */}
      <Modal visible={showStaleWalkModal}>
        <Text variant="h2" style={{ marginBottom: 12 }}>Still walking?</Text>
        <Text variant="body" color="muted" style={{ marginBottom: 24 }}>
          This walk was interrupted more than two hours ago. Pick up where you left off, or end it and review your summary.
        </Text>
        <View style={{ gap: 12 }}>
          <Button variant="primary" label="Resume walk" onPress={handleResumeStaleWalk} />
          <Button variant="secondary" label="End and review" onPress={handleEndStaleWalk} />
        </View>
      </Modal>

      {/* Android approximate location */}
      <Modal
        visible={showPreciseModal}
        onClose={() => {
          setShowPreciseModal(false);
          pendingStartSizeRef.current = null;
          if (!useWalkStore.getState().isTracking) router.back();
        }}
      >
        <Text variant="h2" style={{ marginBottom: 12 }}>Precise Location Is Off</Text>
        <Text variant="body" color="muted" style={{ marginBottom: 24 }}>
          {PRECISE_LOCATION_OFF_MESSAGE}
        </Text>
        <View style={{ gap: 12 }}>
          <Button
            variant="primary"
            label="Open Settings"
            onPress={() => {
              setShowPreciseModal(false);
              pendingStartSizeRef.current = null;
              Linking.openSettings().catch(() => {});
              if (!useWalkStore.getState().isTracking) router.back();
            }}
            testID="precise-location-settings"
          />
          <Button
            variant="ghost"
            label="Not now"
            onPress={() => {
              setShowPreciseModal(false);
              pendingStartSizeRef.current = null;
              if (!useWalkStore.getState().isTracking) router.back();
            }}
          />
        </View>
      </Modal>

      {/* Location Permission Modal */}
      <Modal visible={showLocPermModal} onClose={() => { pendingStartSizeRef.current = null; setShowLocPermModal(false); router.back(); }}>
        <Text variant="h2" style={{ marginBottom: 12 }}>Location Required</Text>
        <Text variant="body" color="muted" style={{ marginBottom: 24 }}>
          We need location access to track your walk and map the areas you pray over.
        </Text>
        <View style={{ gap: 12 }}>
          {locPermCanAskAgain ? (
            <Button
              variant="primary"
              label="Allow Location"
              onPress={() => {
                setShowLocPermModal(false);
                void (async () => {
                  if (!(await ensureLocationPermission())) return;
                  const pendingStartSize = pendingStartSizeRef.current;
                  if (pendingStartSize != null) {
                    startWalk(pendingStartSize);
                    pendingStartSizeRef.current = null;
                    setShowPartySheet(false);
                    await startUpdates();
                    return;
                  }
                  const activeWalk = useWalkStore.getState();
                  if (activeWalk.isTracking && activeWalk.isPaused) {
                    if (activeWalk.wasInterrupted) activeWalk.clearInterrupted();
                    activeWalk.resumeWalk();
                    await startUpdates();
                  }
                })();
              }}
            />
          ) : (
            <Button variant="primary" label="Open Settings" onPress={() => { Linking.openSettings(); setShowLocPermModal(false); router.back(); }} />
          )}
          <Button variant="ghost" label="Not now" onPress={() => { pendingStartSizeRef.current = null; setShowLocPermModal(false); router.back(); }} />
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  topBar: {
    position: 'absolute',
    top: 12,
    left: 16,
    right: 16,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    zIndex: 10,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
    gap: 8,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  gpsError: {
    position: 'absolute',
    top: 68,
    left: 16,
    right: 16,
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderRadius: 12,
    gap: 12,
    zIndex: 10,
  },
  banner: {
    position: 'absolute',
    top: 68,
    left: 16,
    right: 16,
    padding: 12,
    borderRadius: 12,
    zIndex: 10,
  },
  bottomPanel: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 16,
    paddingBottom: 16,
    gap: 16,
    zIndex: 10,
  },
  recenterBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    justifyContent: 'center',
    alignItems: 'center',
    alignSelf: 'flex-end',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
    elevation: 4,
  },
  panelCard: {
    padding: 24,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.15,
    shadowRadius: 16,
    elevation: 16,
  },
  statsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 24,
  },
  statBox: {
    alignItems: 'center',
  },
  partyPill: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    padding: 16,
    marginBottom: 16,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 12,
  },
  sheetContent: {
    padding: 24,
  },
  stepperContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 32,
    marginBottom: 32,
  },
  stepperValue: {
    fontSize: 48,
    lineHeight: 56,
    minWidth: 80,
    textAlign: 'center',
  },
  presets: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 12,
    marginBottom: 32,
  },
  presetChip: {
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
});
