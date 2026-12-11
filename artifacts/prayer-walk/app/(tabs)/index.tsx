import React, { useEffect, useState, useMemo, useRef } from "react";
import { ANDROID_DARK_MAP_STYLE } from "@/lib/map-style";
import { StyleSheet, View, Platform, Pressable, useWindowDimensions } from "react-native";
import MapView, { Polygon, type Region } from "@/components/map";
import {
  buildHotspots,
  circleCoordinates,
  shouldUseHotspots,
  type Hotspot,
} from "@/lib/map-hotspots";
import * as Location from "expo-location";
import * as Linking from "expo-linking";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useFocusEffect, useRouter } from "expo-router";
import {
  useGetCoverage,
  useGetActiveCampaign,
  getGetActiveCampaignQueryKey,
  useGetCurrentUser,
} from "@workspace/api-client-react";
import { h3ToCoordinates, h3ToCenter } from "@/lib/h3";
import { DEFAULT_MAP_CENTER, getCampusCoordinate } from "@/constants/campuses";
import { getRegistrationStatus } from "@/lib/registration";
import { useColors } from "@/hooks/useColors";
import appColors from "@/constants/colors";
import { useShallow } from "zustand/react/shallow";
import { useWalkStore } from "@/lib/state/walk-store";
import { endWalkAndQueue, endWalkInProgress } from "@/lib/state/walk-actions";
import { formatWalkStartTime } from "@/lib/walk-format";
import { Text } from "@/components/Text";
import { Feather } from "@expo/vector-icons";
import { Card } from "@/components/Card";
import { Button } from "@/components/Button";
import { Modal } from "@/components/Modal";
import Animated, {
  useAnimatedStyle,
  withTiming,
  useSharedValue,
} from "react-native-reanimated";

// Height of the tab bar above the home indicator. Both tab layouts in
// app/(tabs)/_layout.tsx use the standard 49 pt bar (NativeTabs on iOS 26,
// React Navigation's bottom tabs elsewhere), and both draw it over the map.
// NativeTabs has no tab-bar-height context, so this is computed rather than
// read from useBottomTabBarHeight().
const TAB_BAR_HEIGHT = 49;
// Web sets an explicit 84 px tab bar in _layout.tsx.
const WEB_TAB_BAR_HEIGHT = 84;
const BOTTOM_CHROME_GAP = 16;
// Matches walk.tsx: wait for a modal's dismiss animation before navigating.
const MODAL_DISMISS_DELAY_MS = 350;

// Cells are kept when their center lies within the viewport grown by half
// its size on every side (0.75 of the full delta from the center). This keeps
// hexes that straddle the edge, and the ones just offscreen, drawn while the
// member pans, instead of popping in after onRegionChangeComplete.
const CULL_PAD_FACTOR = 0.75;

// Apple Maps draws a black outline on overlays unless the stroke color is
// clear, even with strokeWidth 0.
const NO_STROKE = "rgba(0, 0, 0, 0)";

const DEFAULT_REGION: Region = {
  ...DEFAULT_MAP_CENTER,
  latitudeDelta: 0.01,
  longitudeDelta: 0.01,
};

function processCells(
  cells: { h3Index: string; walkCount: number }[] | undefined,
  region: Region,
  baseColor: string,
) {
  if (!cells || cells.length === 0) return [];

  // Cull to the padded region (see CULL_PAD_FACTOR). 0.5 would be exactly
  // the visible viewport.
  const padLat = region.latitudeDelta * CULL_PAD_FACTOR;
  const padLng = region.longitudeDelta * CULL_PAD_FACTOR;
  const minLat = region.latitude - padLat;
  const maxLat = region.latitude + padLat;
  const minLng = region.longitude - padLng;
  const maxLng = region.longitude + padLng;

  const visible = cells.filter((c) => {
    const center = h3ToCenter(c.h3Index);
    if (!center) return false;
    return (
      center.latitude >= minLat &&
      center.latitude <= maxLat &&
      center.longitude >= minLng &&
      center.longitude <= maxLng
    );
  });

  const maxCount = visible.reduce(
    (acc, c) => (c.walkCount > acc ? c.walkCount : acc),
    1,
  );
  const logMax = Math.log10(maxCount + 1);

  return visible
    .sort((a, b) => b.walkCount - a.walkCount)
    .slice(0, 300)
    .map((c) => {
      const alpha = Math.max(
        0.1,
        Math.min(0.8, Math.log10(c.walkCount + 1) / logMax),
      );
      return {
        id: c.h3Index,
        coords: h3ToCoordinates(c.h3Index),
        fillColor: `rgba(${baseColor}, ${alpha})`,
      };
    });
}

type MapShape = {
  coords: { latitude: number; longitude: number }[];
  fillColor: string;
};

// Each layer renders a fixed number of Polygon slots that stay mounted for
// the life of the screen; only their props change. react-native-maps runs
// through the New Architecture's legacy interop layer, and a large swap of
// overlay children in one update (hexes out, hotspots in, as when zooming
// out) crashes iOS in -[AIRMap insertReactSubview:atIndex:] with a nil view.
// Updating props on mounted slots never inserts or removes children.
const SLOTS_PER_LAYER = 300;
// Unused slots: a clear sliver in the open ocean at 0,0.
const EMPTY_SHAPE: MapShape = {
  coords: [
    { latitude: 0, longitude: 0 },
    { latitude: 0.00001, longitude: 0 },
    { latitude: 0, longitude: 0.00001 },
  ],
  fillColor: "rgba(0, 0, 0, 0)",
};

// A hotspot is a faint glow with a stronger core, so busy areas read as heat.
// Glows come first so every core draws on top.
function hotspotShapes(hotspots: Hotspot[], rgb: string): MapShape[] {
  const glows: MapShape[] = [];
  const cores: MapShape[] = [];
  for (const h of hotspots) {
    const t = h.intensity;
    glows.push({
      coords: circleCoordinates(h.center, h.radius),
      fillColor: `rgba(${rgb}, ${(0.18 + 0.22 * t).toFixed(2)})`,
    });
    cores.push({
      coords: circleCoordinates(h.center, h.coreRadius),
      fillColor: `rgba(${rgb}, ${(0.5 + 0.4 * t).toFixed(2)})`,
    });
  }
  return [...glows, ...cores];
}

function ShapeSlots({
  layer,
  shapes,
  visible,
}: {
  layer: string;
  shapes: MapShape[];
  visible: boolean;
}) {
  const slots: React.ReactElement[] = [];
  for (let i = 0; i < SLOTS_PER_LAYER; i++) {
    const shape = (visible && shapes[i]) || EMPTY_SHAPE;
    slots.push(
      <Polygon
        key={`${layer}_${i}`}
        coordinates={shape.coords}
        fillColor={shape.fillColor}
        strokeColor={NO_STROKE}
        strokeWidth={0}
      />,
    );
  }
  return <>{slots}</>;
}

function CampaignBar({ campusId }: { campusId?: string | null }) {
  const colors = useColors();
  const { data: campaign } = useGetActiveCampaign(
    { campusId: campusId ?? undefined },
    {
      query: {
        enabled: !!campusId,
        queryKey: getGetActiveCampaignQueryKey({
          campusId: campusId ?? undefined,
        }),
      },
    },
  );

  const progress = useSharedValue(0);

  useEffect(() => {
    if (campaign && campaign.hasCampaign && campaign.progressPct != null) {
      progress.value = withTiming(campaign.progressPct, { duration: 1000 });
    }
  }, [campaign, progress]);

  const fillStyle = useAnimatedStyle(() => ({
    width: `${progress.value}%`,
  }));

  if (!campaign?.hasCampaign) return null;

  return (
    <Card style={styles.campaignCard}>
      <Text variant="bodySm" weight="semibold" style={{ marginBottom: 8 }}>
        {campaign.name || "Active Campaign"}
      </Text>
      <View style={[styles.barBg, { backgroundColor: colors.secondary }]}>
        <Animated.View
          style={[
            styles.barFill,
            { backgroundColor: colors.accent },
            fillStyle,
          ]}
        />
      </View>
      <View style={styles.campaignStats}>
        <Text variant="caption" color="muted">
          {campaign.coveredCount} / {campaign.targetCount} cells
        </Text>
        <Text variant="caption" color="accentText" weight="bold">
          {Math.round(campaign.progressPct || 0)}%
        </Text>
      </View>
    </Card>
  );
}

export default function HomeMapScreen() {
  const colors = useColors();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const mapRef = useRef<MapView>(null);

  const {
    data: user,
    isSuccess: userLoaded,
    isError: userFailed,
    refetch: refetchUser,
    isFetching: userFetching,
  } = useGetCurrentUser();
  const campusId = user?.campusId;

  useEffect(() => {
    if (userLoaded && !campusId) {
      let cancelled = false;
      getRegistrationStatus().then((status) => {
        if (cancelled) return;
        router.replace(status ? "/onboarding" : "/register");
      });
      return () => {
        cancelled = true;
      };
    }
  }, [userLoaded, campusId, router]);

  const [region, setRegion] = useState<Region>(DEFAULT_REGION);
  const initialCenterDone = useRef(false);
  // Drives MapView's showsUserLocation. Left false until permission is
  // actually granted, because the blue-dot layer asks iOS for location on its
  // own and would raise the system prompt at launch.
  const [hasLocationPermission, setHasLocationPermission] = useState(false);

  // On startup, center the map on the member's location when permission has
  // already been granted, otherwise on their campus, otherwise keep the
  // church's default center (map.defaultCenter in church.json).
  //
  // This never asks for permission. The prompt belongs to a moment the member
  // understands, tapping Begin Walk or Recenter, not to app launch, where it
  // can land on top of the registration form with no explanation.
  useEffect(() => {
    if (!userLoaded || initialCenterDone.current) return;
    initialCenterDone.current = true;
    let cancelled = false;

    const centerOn = (latitude: number, longitude: number) => {
      if (cancelled) return;
      const target = { latitude, longitude, latitudeDelta: 0.01, longitudeDelta: 0.01 };
      // Programmatic moves do not reliably fire onRegionChangeComplete
      // (react-native-maps through the new-architecture interop layer), and
      // hex culling uses this state, so set it directly.
      setRegion(target);
      try {
        mapRef.current?.animateToRegion?.(target, 600);
      } catch {
        // web stub has no imperative API; keep default
      }
    };

    (async () => {
      try {
        const { status } = await Location.getForegroundPermissionsAsync();
        if (status === Location.PermissionStatus.GRANTED) {
          if (!cancelled) setHasLocationPermission(true);
          const loc =
            (await Location.getLastKnownPositionAsync()) ??
            (await Location.getCurrentPositionAsync({
              accuracy: Location.Accuracy.Balanced,
            }));
          if (loc) {
            centerOn(loc.coords.latitude, loc.coords.longitude);
            return;
          }
        }
      } catch {
        // fall through to campus fallback
      }
      const campus = getCampusCoordinate(campusId);
      if (campus) centerOn(campus.latitude, campus.longitude);
    })();

    return () => {
      cancelled = true;
    };
  }, [userLoaded, campusId]);

  // Permission is usually granted on the walk screen, so re-check on focus to
  // turn the blue dot on when the member comes back from a walk.
  useFocusEffect(
    React.useCallback(() => {
      let cancelled = false;
      Location.getForegroundPermissionsAsync()
        .then(({ status }) => {
          if (!cancelled && status === Location.PermissionStatus.GRANTED) {
            setHasLocationPermission(true);
          }
        })
        .catch(() => {});
      return () => {
        cancelled = true;
      };
    }, []),
  );

  // A walk that is still active, or was cut off when the app closed. Begin
  // Walk must never silently continue it, so the member picks.
  const walk = useWalkStore(
    useShallow((s) => ({
      inProgress: s.isTracking,
      startedAt: s.startedAt,
      isPaused: s.isPaused,
      wasInterrupted: s.wasInterrupted,
    })),
  );
  const [resumePromptOpen, setResumePromptOpen] = useState(false);
  const [endingOldWalk, setEndingOldWalk] = useState(false);
  const walkStartLabel = formatWalkStartTime(walk.startedAt);

  const handleBeginWalk = () => {
    if (useWalkStore.getState().isTracking) {
      setResumePromptOpen(true);
      return;
    }
    router.push("/walk");
  };

  // iOS can't present the walk screen's sheet while this modal is still
  // animating out, so navigate after the dismiss animation.
  const afterPromptCloses = (fn: () => void) => {
    if (!resumePromptOpen) return fn();
    setResumePromptOpen(false);
    setTimeout(fn, MODAL_DISMISS_DELAY_MS);
  };

  const handleResumeWalk = () => {
    afterPromptCloses(() => router.push("/walk"));
  };

  const handleEndWalkForReview = () => {
    if (endWalkInProgress()) router.push("/walk-summary");
  };

  const handleEndAndStartNew = async () => {
    if (endingOldWalk) return;
    setEndingOldWalk(true);
    try {
      await endWalkAndQueue(campusId);
      afterPromptCloses(() => router.push("/walk"));
    } catch {
      // The old walk is ended but not queued; its summary can still save it.
      afterPromptCloses(() => router.push("/walk-summary"));
    } finally {
      setEndingOldWalk(false);
    }
  };

  const [showCommunity, setShowCommunity] = useState(true);
  const [showPersonal, setShowPersonal] = useState(true);

  // The community layer is one shared citywide map, so it is not filtered by
  // the member's campus. Most covered cells carry the 'unassigned' campus, and
  // a campus filter here left the layer empty. This also matches the campaign
  // banner, which counts covered cells across every campus.
  const { data: communityCells } = useGetCoverage({});
  const { data: personalCells } = useGetCoverage({ personal: true });

  // Zoomed out past a neighborhood, hexes are a few pixels wide, so the map
  // shows hotspots instead (lib/map-hotspots.ts).
  const { width: screenWidth } = useWindowDimensions();
  const useHotspots = shouldUseHotspots(region);

  const communityShapes = useMemo<MapShape[]>(
    () =>
      useHotspots
        ? hotspotShapes(
            buildHotspots(communityCells, region, screenWidth),
            "180, 50, 35",
          )
        : processCells(communityCells, region, "180, 50, 35"),
    [communityCells, region, screenWidth, useHotspots],
  );
  const personalShapes = useMemo<MapShape[]>(
    () =>
      useHotspots
        ? hotspotShapes(
            buildHotspots(personalCells, region, screenWidth),
            "201, 168, 124",
          )
        : processCells(personalCells, region, "201, 168, 124"),
    [personalCells, region, screenWidth, useHotspots],
  );

  // Shown when Recenter can't locate the member because location is off.
  // Without it the button looks broken: tapping it does nothing at all.
  const [locationOffOpen, setLocationOffOpen] = useState(false);

  // Tapping Recenter is the member asking to be located, so this is the right
  // place to raise the system prompt.
  const recenter = async () => {
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== "granted") {
        // Once denied, iOS won't show the prompt again, so the only way back
        // is the Settings app.
        setLocationOffOpen(true);
        return;
      }
      setHasLocationPermission(true);
      const loc = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      const target = {
        latitude: loc.coords.latitude,
        longitude: loc.coords.longitude,
        latitudeDelta: 0.01,
        longitudeDelta: 0.01,
      };
      setRegion(target);
      mapRef.current?.animateToRegion(target, 1000);
    } catch (e) {
      // ignore
    }
  };

  const isWeb = Platform.OS === "web";
  const topInset = isWeb ? 67 : insets.top + 8;
  const bottomInset = isWeb
    ? WEB_TAB_BAR_HEIGHT + BOTTOM_CHROME_GAP
    : insets.bottom + TAB_BAR_HEIGHT + BOTTOM_CHROME_GAP;

  return (
    <View style={styles.container}>
      <MapView
        ref={mapRef}
        style={StyleSheet.absoluteFillObject}
        mapType={Platform.OS === 'ios' ? 'mutedStandard' : 'standard'}
        customMapStyle={Platform.OS === 'android' ? ANDROID_DARK_MAP_STYLE : undefined}
        userInterfaceStyle="dark"
        initialRegion={DEFAULT_REGION}
        onRegionChangeComplete={setRegion}
        showsUserLocation={hasLocationPermission}
        showsMyLocationButton={false}
        showsCompass={false}
      >
        <ShapeSlots
          layer="comm"
          shapes={communityShapes}
          visible={showCommunity}
        />
        <ShapeSlots
          layer="pers"
          shapes={personalShapes}
          visible={showPersonal}
        />
      </MapView>

      <View
        style={[styles.topChrome, { top: topInset }]}
        pointerEvents="box-none"
      >
        {/* Without this the map sits blank and silent when the server can't be
            reached, which reads as a broken app. Say what happened, offer a retry. */}
        {userFailed && !userFetching ? (
          <Card style={styles.offlineCard} testID="home-connection-error">
            <Text
              variant="bodySm"
              weight="semibold"
              style={{ marginBottom: 4 }}
            >
              Can&apos;t reach Prayer Walk
            </Text>
            <Text variant="caption" color="muted" style={{ marginBottom: 12 }}>
              Your walks are saved on this device and will sync once you&apos;re
              back online.
            </Text>
            <Pressable
              onPress={() => refetchUser()}
              accessibilityRole="button"
              accessibilityLabel="Retry connection"
              testID="home-connection-retry"
              style={({ pressed }) => [
                styles.retryButton,
                {
                  backgroundColor: colors.accent,
                  borderRadius: colors.radius.full,
                },
                pressed && { opacity: 0.8 },
              ]}
            >
              <Text
                variant="caption"
                weight="bold"
                style={{ color: colors.primaryForeground }}
              >
                TRY AGAIN
              </Text>
            </Pressable>
          </Card>
        ) : null}
        <CampaignBar campusId={campusId} />
        <View style={styles.legendRow}>
          <Pressable
            onPress={() => setShowPersonal((v) => !v)}
            accessibilityRole="togglebutton"
            accessibilityLabel="My walks layer"
            accessibilityState={{ selected: showPersonal, checked: showPersonal }}
            testID="legend-my-walks"
            style={[
              styles.legendChip,
              {
                backgroundColor: colors.card,
                borderRadius: colors.radius.full,
              },
              !showPersonal && styles.legendChipOff,
            ]}
          >
            <View
              style={[
                styles.legendSwatch,
                { backgroundColor: "rgba(201, 168, 124, 0.85)" },
              ]}
            />
            <Text variant="caption" weight="semibold">
              My walks
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setShowCommunity((v) => !v)}
            accessibilityRole="togglebutton"
            accessibilityLabel="Community walks layer"
            accessibilityState={{ selected: showCommunity, checked: showCommunity }}
            testID="legend-community"
            style={[
              styles.legendChip,
              {
                backgroundColor: colors.card,
                borderRadius: colors.radius.full,
              },
              !showCommunity && styles.legendChipOff,
            ]}
          >
            <View
              style={[
                styles.legendSwatch,
                { backgroundColor: "rgba(180, 50, 35, 0.85)" },
              ]}
            />
            <Text variant="caption" weight="semibold">
              Community
            </Text>
          </Pressable>
        </View>
      </View>

      <View
        style={[styles.bottomChrome, { bottom: bottomInset }]}
        pointerEvents="box-none"
      >
        <Pressable
          style={[styles.recenterButton, { backgroundColor: colors.card }]}
          onPress={recenter}
          accessibilityRole="button"
          accessibilityLabel="Recenter map"
          testID="recenter-button"
        >
          <Feather name="navigation" size={20} color={colors.foreground} />
        </Pressable>

        {walk.inProgress ? (
          <Card style={styles.walkInProgressCard} testID="walk-in-progress-card">
            <Text variant="bodySm" weight="semibold" style={{ marginBottom: 4 }}>
              Walk in progress
            </Text>
            <Text variant="caption" color="muted" style={{ marginBottom: 12 }}>
              {`Started ${walkStartLabel}${
                walk.wasInterrupted
                  ? ". Recording stopped when the app closed."
                  : walk.isPaused
                    ? ". Paused."
                    : ""
              }`}
            </Text>
            <View style={styles.walkInProgressActions}>
              <Button
                variant="primary"
                size="sm"
                label="Resume"
                onPress={handleResumeWalk}
                style={{ flex: 1 }}
                testID="walk-in-progress-resume"
              />
              <Button
                variant="secondary"
                size="sm"
                label="End"
                onPress={handleEndWalkForReview}
                style={{ flex: 1 }}
                testID="walk-in-progress-end"
              />
            </View>
          </Card>
        ) : null}

        <Pressable
          style={({ pressed }) => [
            styles.beginButton,
            {
              backgroundColor: colors.accent,
              borderRadius: colors.radius.full,
            },
            pressed && { opacity: 0.8 },
          ]}
          onPress={handleBeginWalk}
          accessibilityRole="button"
          accessibilityLabel="Begin Walk"
          testID="begin-walk-button"
        >
          <Feather name="play" size={20} color={colors.primaryForeground} />
          <Text variant="h3" style={{ color: colors.primaryForeground }}>
            Begin Walk
          </Text>
        </Pressable>
      </View>

      <Modal
        visible={resumePromptOpen}
        onClose={() => !endingOldWalk && setResumePromptOpen(false)}
      >
        <Text variant="h2" style={{ marginBottom: 12 }}>
          Walk in Progress
        </Text>
        <Text variant="body" color="muted" style={{ marginBottom: 24 }}>
          {`Resume your walk from ${walkStartLabel}?`}
        </Text>
        <View style={{ gap: 12 }}>
          <Button
            variant="primary"
            label="Resume"
            onPress={handleResumeWalk}
            disabled={endingOldWalk}
            testID="resume-prompt-resume"
          />
          <Button
            variant="secondary"
            label={endingOldWalk ? "Saving..." : "End it and start new"}
            onPress={() => void handleEndAndStartNew()}
            disabled={endingOldWalk}
            testID="resume-prompt-end-start-new"
          />
          <Button
            variant="ghost"
            label="Cancel"
            onPress={() => setResumePromptOpen(false)}
            disabled={endingOldWalk}
          />
        </View>
      </Modal>

      <Modal
        visible={locationOffOpen}
        onClose={() => setLocationOffOpen(false)}
      >
        <Text variant="h2" style={{ marginBottom: 12 }}>
          Location Is Off
        </Text>
        <Text variant="body" color="muted" style={{ marginBottom: 24 }}>
          To center the map on where you are, allow location access for Prayer
          Walk in Settings.
        </Text>
        <View style={{ gap: 12 }}>
          <Button
            variant="primary"
            label="Open Settings"
            onPress={() => {
              setLocationOffOpen(false);
              Linking.openSettings().catch(() => {});
            }}
            testID="location-off-settings"
          />
          <Button
            variant="ghost"
            label="Not now"
            onPress={() => setLocationOffOpen(false)}
          />
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: appColors.dark.background,
  },
  topChrome: {
    position: "absolute",
    left: 16,
    right: 16,
    zIndex: 10,
    alignItems: "center",
  },
  campaignCard: {
    width: "100%",
    maxWidth: 400,
    padding: 16,
  },
  offlineCard: {
    width: "100%",
    maxWidth: 400,
    padding: 16,
    marginBottom: 10,
    alignItems: "flex-start",
  },
  retryButton: {
    paddingVertical: 8,
    paddingHorizontal: 16,
  },
  barBg: {
    height: 8,
    borderRadius: 4,
    overflow: "hidden",
    marginBottom: 8,
  },
  barFill: {
    height: "100%",
  },
  campaignStats: {
    flexDirection: "row",
    justifyContent: "space-between",
  },
  legendRow: {
    flexDirection: "row",
    gap: 8,
    marginTop: 10,
  },
  legendChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 6,
    paddingHorizontal: 12,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
    elevation: 4,
  },
  legendChipOff: {
    opacity: 0.45,
  },
  legendSwatch: {
    width: 12,
    height: 12,
    borderRadius: 3,
  },
  bottomChrome: {
    position: "absolute",
    left: 16,
    right: 16,
    zIndex: 10,
    alignItems: "center",
    gap: 16,
  },
  recenterButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    justifyContent: "center",
    alignItems: "center",
    alignSelf: "flex-end",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
    elevation: 4,
  },
  walkInProgressCard: {
    width: "100%",
    maxWidth: 400,
    padding: 16,
  },
  walkInProgressActions: {
    flexDirection: "row",
    gap: 12,
  },
  beginButton: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 16,
    paddingHorizontal: 32,
    gap: 12,
    shadowColor: appColors.dark.accent,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.4,
    shadowRadius: 12,
    elevation: 8,
  },
});
