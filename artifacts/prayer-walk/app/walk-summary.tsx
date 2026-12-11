import React, { useMemo, useRef, useState, useEffect } from 'react';
import { ANDROID_DARK_MAP_STYLE } from '@/lib/map-style';
import { StyleSheet, View, TextInput, Platform } from 'react-native';
import { useRouter } from 'expo-router';
import MapView, { Polyline, Polygon } from '@/components/map';
import { useQueryClient } from '@tanstack/react-query';
import NetInfo from '@react-native-community/netinfo';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  flushWalkStorage,
  isValidationFailure,
  selectCanSaveWalk,
  useWalkStore,
} from '@/lib/state/walk-store';
import { regionForRoute, splitRouteSegments } from '@/lib/map-region';
import { DEFAULT_MAP_CENTER, getCampusCoordinate } from '@/constants/campuses';
import { useColors } from '@/hooks/useColors';
import { withAlpha } from '@/constants/colors';
import { Text } from '@/components/Text';
import { Button } from '@/components/Button';
import { Card } from '@/components/Card';
import { Modal } from '@/components/Modal';
import { KeyboardAwareScrollViewCompat } from '@/components/KeyboardAwareScrollViewCompat';
import { h3ToCoordinates } from '@/lib/h3';
import { distanceUnitLabel, metersToDisplay } from '@/lib/units';
import { useGetCurrentUser } from '@workspace/api-client-react';
import { refreshAfterUpload } from '@/lib/refresh-after-upload';
import { uploadQueuedWalk } from '@/lib/state/walk-actions';

// Matches the API's reflection limit; longer text is rejected with a 400.
const MAX_REFLECTION_LENGTH = 5000;
// Space between the bottom of the focused Reflection box and the keyboard.
const REFLECTION_KEYBOARD_GAP = 32;
// Keeps the three-across stats from wrapping at the largest text sizes.
const STAT_MAX_FONT_SCALE = 1.4;
// Same downtown default the walk screen uses when nothing better is known.

function formatTime(ms: number) {
  const mins = Math.floor(ms / 60000);
  if (mins < 60) return `${mins}m`;
  return `${Math.floor(mins / 60)}h ${mins % 60}m`;
}

export default function WalkSummaryScreen() {
  const colors = useColors();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const { data: user } = useGetCurrentUser();

  const {
    routePoints,
    segmentBreaks,
    h3Cells,
    distanceMeters,
    partySize,
    activeMsBase,
    reflectionDraft: reflection,
    setReflectionDraft: setReflection,
    buildPayload,
    enqueueWalk,
    updateOutboxReflection,
    deferOutboxItem,
    removeOutboxItem,
    reset,
  } = useWalkStore();

  const [showDiscardConfirm, setShowDiscardConfirm] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isOffline, setIsOffline] = useState(false);
  const [saveState, setSaveState] = useState<'idle' | 'saved' | 'queued' | 'failed'>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);
  // Only offered when the failed walk can still upload later on its own.
  const [canKeepForLater, setCanKeepForLater] = useState(false);
  const queuedWalkId = useRef<string | null>(null);
  const mapRef = useRef<MapView>(null);

  useEffect(() => {
    const updateNetworkState = (state: { isConnected: boolean | null; isInternetReachable: boolean | null }) => {
      setIsOffline(!(state.isConnected && state.isInternetReachable));
    };
    NetInfo.fetch().then(updateNetworkState);
    return NetInfo.addEventListener(updateNetworkState);
  }, []);

  const segments = useMemo(
    () => splitRouteSegments(routePoints, segmentBreaks),
    [routePoints, segmentBreaks],
  );

  // A walk with no GPS points has nothing to upload; offer Discard instead.
  const canSave = selectCanSaveWalk({ routePoints });

  // Open on the route (fitToCoordinates refines it on map ready), or on the
  // member's campus, never on the default 0,0 coordinate. The map reads
  // initialRegion once, on mount.
  const campusId = user?.campusId;
  const initialRegion = useMemo(
    () => regionForRoute(routePoints, getCampusCoordinate(campusId) ?? DEFAULT_MAP_CENTER),
    [routePoints, campusId],
  );

  const hexPolygons = useMemo(() => {
    return h3Cells.map((id) => ({
      id,
      coords: h3ToCoordinates(id),
    }));
  }, [h3Cells]);

  const onMapReady = () => {
    if (routePoints.length === 0 || !mapRef.current) return;
    const lats = routePoints.map((p) => p.lat);
    const lngs = routePoints.map((p) => p.lng);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const minLng = Math.min(...lngs);
    const maxLng = Math.max(...lngs);
    
    mapRef.current.fitToCoordinates(
      [
        { latitude: minLat, longitude: minLng },
        { latitude: maxLat, longitude: maxLng },
      ],
      { edgePadding: { top: 40, right: 40, bottom: 40, left: 40 }, animated: false }
    );
  };

  const handleSave = async () => {
    if (isSaving) return;
    if (!selectCanSaveWalk(useWalkStore.getState())) {
      setShowDiscardConfirm(true);
      return;
    }
    setIsSaving(true);
    setSaveError(null);
    setCanKeepForLater(false);
    try {
      const currentReflection = useWalkStore.getState().reflectionDraft.trim() || null;
      const retrying = queuedWalkId.current != null;
      if (!queuedWalkId.current) {
        const payload = buildPayload({
          reflection: currentReflection,
          campusId: user?.campusId,
        });
        queuedWalkId.current = payload.clientWalkId;
        await enqueueWalk(payload);
      } else {
        // Retry Save sends what the box says now, not the text from the
        // first attempt.
        await updateOutboxReflection(queuedWalkId.current, currentReflection);
      }

      // Protect the just-enqueued record even if the app is terminated before
      // the network request settles.
      await flushWalkStorage();
      // Upload only this walk, and never hold the screen longer than ~25 s.
      // Older queued walks keep uploading in the background.
      await uploadQueuedWalk(queuedWalkId.current!, { retry: retrying });

      const queuedItem = useWalkStore
        .getState()
        .outbox.find((item) => item.id === queuedWalkId.current);

      if (queuedItem?.isPermanentFailure) {
        setSaveState('failed');
        // A rejected payload will fail the same way every time; anything else
        // (auth, missing campus, etc.) may succeed on a later background retry.
        setCanKeepForLater(!isValidationFailure(queuedItem));
        setSaveError(
          queuedItem.lastError ||
            "We couldn't upload this walk. It's still saved on this device.",
        );
        return;
      }

      // Invalidate after a confirmed upload. Queued data stays local until the
      // background retry completes, so it must not be presented as history yet.
      if (!queuedItem) {
        refreshAfterUpload(queryClient);
        setSaveState('saved');
      } else {
        setSaveState('queued');
      }
    } catch {
      setSaveState('failed');
      setSaveError(
        "We couldn't secure this walk on your device. Please keep this screen open and try again.",
      );
    } finally {
      setIsSaving(false);
    }
  };

  // dismissTo pops back to the existing tabs navigator; replace() would
  // stack a second one on top of it.
  const handleDone = () => {
    reset();
    router.dismissTo('/(tabs)');
  };

  const handleDiscard = async () => {
    // A failed save leaves the walk in the outbox; discarding must drop it too.
    if (queuedWalkId.current) {
      await removeOutboxItem(queuedWalkId.current).catch(() => {});
    }
    reset();
    router.dismissTo('/(tabs)');
  };

  const handleKeepForLater = async () => {
    if (!queuedWalkId.current) return;
    try {
      await deferOutboxItem(queuedWalkId.current);
    } catch {
      setSaveError(
        "We couldn't secure this walk on your device. Please keep this screen open and try again.",
      );
      return;
    }
    handleDone();
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={styles.mapContainer}>
        <MapView
          ref={mapRef}
          style={StyleSheet.absoluteFillObject}
          initialRegion={initialRegion}
          mapType={Platform.OS === 'ios' ? 'mutedStandard' : 'standard'}
          customMapStyle={Platform.OS === 'android' ? ANDROID_DARK_MAP_STYLE : undefined}
          userInterfaceStyle="dark"
          onMapReady={onMapReady}
          scrollEnabled={false}
          zoomEnabled={false}
          pitchEnabled={false}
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
      </View>

      {/* bottomOffset keeps the whole Reflection box, not just the caret line,
          clear of the keyboard when it scrolls into view. */}
      <KeyboardAwareScrollViewCompat
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        bottomOffset={REFLECTION_KEYBOARD_GAP}
      >
        <Text variant="h1" style={{ marginBottom: 24 }}>Walk Complete</Text>

        <View style={styles.statsRow}>
          <Card style={styles.statBox}>
            <Text variant="h2" maxFontSizeMultiplier={STAT_MAX_FONT_SCALE}>{metersToDisplay(distanceMeters).toFixed(2)}</Text>
            <Text variant="caption" color="muted" maxFontSizeMultiplier={STAT_MAX_FONT_SCALE}>{distanceUnitLabel()}</Text>
          </Card>
          <Card style={styles.statBox}>
            <Text variant="h2" maxFontSizeMultiplier={STAT_MAX_FONT_SCALE}>{formatTime(activeMsBase)}</Text>
            <Text variant="caption" color="muted" maxFontSizeMultiplier={STAT_MAX_FONT_SCALE}>Duration</Text>
          </Card>
          <Card style={styles.statBox}>
            <Text variant="h2" maxFontSizeMultiplier={STAT_MAX_FONT_SCALE}>{h3Cells.length}</Text>
            <Text variant="caption" color="muted" maxFontSizeMultiplier={STAT_MAX_FONT_SCALE}>Areas</Text>
          </Card>
        </View>

        <Card style={styles.groupCard}>
          <Text variant="body" weight="medium">
            {partySize === 1
              ? "You walked this one on your own"
              : `You walked with ${partySize - 1} other ${partySize === 2 ? 'person' : 'people'}`}
          </Text>
        </Card>

        <View style={styles.reflectionSection}>
          <Text variant="h3" style={{ marginBottom: 8 }}>Reflection (Optional)</Text>
          <Text variant="bodySm" color="muted" style={{ marginBottom: 16 }}>
            Private notes from your walk. Not visible to the community.
          </Text>
          <TextInput
            style={[styles.input, { backgroundColor: colors.card, color: colors.foreground, borderColor: colors.border }]}
            multiline
            numberOfLines={4}
            placeholder="What did you pray for? Who did you meet?"
            placeholderTextColor={colors.mutedForeground}
            accessibilityLabel="Reflection, optional"
            accessibilityHint="Private notes from your walk. Not visible to the community."
            value={reflection}
            onChangeText={setReflection}
            maxLength={MAX_REFLECTION_LENGTH}
            textAlignVertical="top"
          />
        </View>
        
        {isOffline && (
          <View style={[styles.offlineNotice, { backgroundColor: colors.secondary }]}>
            <Text variant="bodySm" color="muted">Offline. Saving will queue this walk on your device.</Text>
          </View>
        )}
        {saveState === 'saved' ? (
          <View style={[styles.saveNotice, { backgroundColor: colors.secondary }]}>
            <Text variant="bodySm" color="muted">Walk saved to your history.</Text>
          </View>
        ) : null}
        {saveState === 'queued' ? (
          <View style={[styles.saveNotice, { backgroundColor: colors.secondary }]}>
            <Text variant="bodySm" color="muted">
              Walk saved on this device. We&apos;ll upload it automatically when you&apos;re online.
            </Text>
          </View>
        ) : null}
        {!canSave && saveState === 'idle' ? (
          <View style={[styles.saveNotice, { backgroundColor: colors.secondary }]}>
            <Text variant="bodySm" color="muted">
              No GPS points were recorded on this walk, so there is nothing to save. Please discard it.
            </Text>
          </View>
        ) : null}
        {saveError ? (
          <Text variant="bodySm" style={{ color: colors.accentText, marginTop: 12 }}>
            {saveError}
          </Text>
        ) : null}
      </KeyboardAwareScrollViewCompat>

      <View style={[styles.footer, { backgroundColor: colors.background, borderTopColor: colors.border, paddingBottom: insets.bottom + 16 }]}>
        <View style={styles.actionsRow}>
          {(saveState === 'idle' || saveState === 'failed') && canSave ? (
            <Button
              variant="ghost"
              label="Discard"
              onPress={() => setShowDiscardConfirm(true)}
              disabled={isSaving}
              style={{ flex: 1 }}
              labelStyle={{ color: colors.accentText }}
            />
          ) : null}
          {!canSave && saveState === 'idle' ? (
            <Button
              variant="primary"
              label="Discard Walk"
              onPress={() => setShowDiscardConfirm(true)}
              style={{ flex: 2 }}
              testID="discard-empty-walk-button"
            />
          ) : (
            <Button
              variant="primary"
              label={
                isSaving
                  ? "Saving..."
                  : saveState === 'saved' || saveState === 'queued'
                    ? 'Done'
                    : saveState === 'failed'
                      ? 'Retry Save'
                      : 'Save Walk'
              }
              onPress={saveState === 'saved' || saveState === 'queued' ? handleDone : handleSave}
              disabled={isSaving}
              style={{ flex: 2 }}
              testID="save-walk-button"
            />
          )}
        </View>
        {saveState === 'saved' ? (
          <Button
            variant="ghost"
            label="Share a Story from This Walk"
            onPress={() => router.push('/share-story')}
            style={{ marginTop: 8 }}
            testID="summary-share-story"
          />
        ) : null}
        {saveState === 'failed' && canKeepForLater && !isSaving ? (
          <Button
            variant="ghost"
            label="Keep on device and retry later"
            onPress={handleKeepForLater}
            style={{ marginTop: 8 }}
          />
        ) : null}
      </View>

      <Modal visible={showDiscardConfirm} onClose={() => setShowDiscardConfirm(false)}>
        <Text variant="h2" style={{ marginBottom: 12 }}>Discard Walk?</Text>
        <Text variant="body" color="muted" style={{ marginBottom: 24 }}>
          This deletes your walk permanently. It won't be saved to your history or the community map.
        </Text>
        <View style={{ gap: 12 }}>
          <Button variant="outline" label="Discard" onPress={() => void handleDiscard()} labelStyle={{ color: colors.accentText }} />
          <Button variant="primary" label="Cancel" onPress={() => setShowDiscardConfirm(false)} />
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  mapContainer: {
    height: 250,
    width: '100%',
  },
  content: {
    padding: 24,
    paddingBottom: 120,
  },
  statsRow: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 16,
  },
  statBox: {
    flex: 1,
    alignItems: 'center',
    padding: 16,
  },
  groupCard: {
    marginBottom: 32,
    alignItems: 'center',
  },
  reflectionSection: {
    marginBottom: 24,
  },
  input: {
    minHeight: 120,
    borderWidth: 1,
    borderRadius: 16,
    padding: 16,
    fontSize: 16,
    fontFamily: 'Inter_400Regular',
  },
  offlineNotice: {
    padding: 16,
    borderRadius: 12,
    alignItems: 'center',
  },
  saveNotice: {
    padding: 16,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 12,
  },
  footer: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    padding: 24,
    paddingBottom: 16,
    borderTopWidth: 1,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 12,
  },
});
