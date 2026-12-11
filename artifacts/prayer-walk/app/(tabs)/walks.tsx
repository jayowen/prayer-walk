import React, { useMemo, useState } from 'react';
import { View, StyleSheet, FlatList, ActivityIndicator } from 'react-native';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  useGetCoverageStats,
  listCommunityWalks,
  listMyWalks,
  getListCommunityWalksQueryKey,
  getListMyWalksQueryKey,
  type CommunityWalk,
  type Walk,
} from '@workspace/api-client-react';
import { useColors } from '@/hooks/useColors';
import { Text } from '@/components/Text';
import { Card } from '@/components/Card';
import { Button } from '@/components/Button';
import { Feather } from '@expo/vector-icons';
import { Modal } from '@/components/Modal';
import { useWalkStore, type OutboxItem } from '@/lib/state/walk-store';
import { refreshAfterUpload } from '@/lib/refresh-after-upload';
import { formatShortDistance } from '@/lib/units';
import {
  displayCellCount,
  formatDurationBetween,
  formatRelativeDate,
} from '@/lib/walk-format';

const PAGE_SIZE = 20;
// Stat numbers sit three to a row; past this they wrap or clip.
const STAT_MAX_FONT_SCALE = 1.4;

// A walk saved between two page fetches shifts later pages by one, so the
// same walk can show up on two pages. Keep the first copy.
function dedupeById<T extends { id: string }>(walks: T[]): T[] {
  const seen = new Set<string>();
  return walks.filter((walk) => {
    if (seen.has(walk.id)) return false;
    seen.add(walk.id);
    return true;
  });
}

function formatDistance(miles: number) {
  return formatShortDistance(miles);
}

function WalkCard({ walk, isCommunity }: { walk: Walk | CommunityWalk; isCommunity: boolean }) {
  const colors = useColors();
  const campusName = 'campusName' in walk ? walk.campusName : null;
  // The community feed may drop cellCount and send startedAt as a date only;
  // leave out what can't be shown instead of rendering NaN or a wrong day.
  const cellCount = displayCellCount((walk as { cellCount?: unknown }).cellCount);
  const duration = formatDurationBetween(walk.startedAt, walk.endedAt);

  return (
    <Card style={styles.card}>
      <View style={styles.cardHeader}>
        <Text variant="bodySm" color="muted" weight="medium">
          {formatRelativeDate(walk.startedAt)}
        </Text>
        {walk.partySize > 1 && (
          <View style={[styles.partyBadge, { backgroundColor: colors.secondary }]}>
            <Feather name="users" size={12} color={colors.foreground} />
            <Text variant="caption" maxFontSizeMultiplier={STAT_MAX_FONT_SCALE}>{walk.partySize}</Text>
          </View>
        )}
      </View>
      
      <View style={styles.cardStats}>
        <View style={styles.stat}>
          <Text variant="h2" maxFontSizeMultiplier={STAT_MAX_FONT_SCALE}>{formatDistance(walk.distanceMiles)}</Text>
          <Text variant="caption" color="muted" maxFontSizeMultiplier={STAT_MAX_FONT_SCALE}>Distance</Text>
        </View>
        {duration != null ? (
          <View style={styles.stat}>
            <Text variant="h2" maxFontSizeMultiplier={STAT_MAX_FONT_SCALE}>{duration}</Text>
            <Text variant="caption" color="muted" maxFontSizeMultiplier={STAT_MAX_FONT_SCALE}>Duration</Text>
          </View>
        ) : null}
        {cellCount != null ? (
          <View style={styles.stat}>
            <Text variant="h2" maxFontSizeMultiplier={STAT_MAX_FONT_SCALE}>{cellCount}</Text>
            <Text variant="caption" color="muted" maxFontSizeMultiplier={STAT_MAX_FONT_SCALE}>Areas</Text>
          </View>
        ) : null}
      </View>
      
      {isCommunity && campusName ? (
        <Text variant="caption" color="muted" style={{ marginTop: 12 }}>
          {campusName}
        </Text>
      ) : null}
    </Card>
  );
}

/** "Walk from Today" / "Walk from Oct 6, 2026" for a queued walk. */
function outboxItemLabel(item: OutboxItem): string {
  const day = formatRelativeDate(item.payload.startedAt);
  return day ? `Walk from ${day === 'Today' || day === 'Yesterday' ? day.toLowerCase() : day}` : 'Walk';
}

/**
 * Walks saved on this phone that have not reached the server yet. Items
 * still retrying on their own are summarized; items the server rejected
 * (they wait for the member) are listed with Retry and Discard.
 */
function OutboxRow() {
  const colors = useColors();
  const queryClient = useQueryClient();
  const outbox = useWalkStore((s) => s.outbox);
  const retryOutbox = useWalkStore((s) => s.retryOutbox);
  const removeOutboxItem = useWalkStore((s) => s.removeOutboxItem);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [discardItem, setDiscardItem] = useState<OutboxItem | null>(null);
  const [rowError, setRowError] = useState<string | null>(null);

  const waiting = outbox.filter((item) => !item.isPermanentFailure);
  const failed = outbox.filter((item) => item.isPermanentFailure);
  if (outbox.length === 0 && !discardItem) return null;

  const handleRetry = async (item: OutboxItem) => {
    if (busyId) return;
    setBusyId(item.id);
    setRowError(null);
    try {
      const result = await retryOutbox([item.id]);
      if (result.uploaded > 0) refreshAfterUpload(queryClient);
      const after = useWalkStore.getState().outbox.find((i) => i.id === item.id);
      if (after?.isPermanentFailure) {
        setRowError("That walk still couldn't upload. You can try again later or discard it.");
      }
    } catch {
      setRowError("We couldn't retry right now. Please try again.");
    } finally {
      setBusyId(null);
    }
  };

  const confirmDiscard = async () => {
    const item = discardItem;
    setDiscardItem(null);
    if (!item) return;
    try {
      await removeOutboxItem(item.id);
    } catch {
      setRowError("We couldn't discard that walk. Please try again.");
    }
  };

  const waitingLabel = `${waiting.length} ${waiting.length === 1 ? 'walk' : 'walks'} saved on this phone, waiting to upload`;

  return (
    <View style={{ gap: 8 }}>
      {waiting.length > 0 ? (
        <View
          style={[styles.outboxRow, { backgroundColor: colors.card, borderRadius: colors.radius.button }]}
          accessible
          accessibilityLabel={`${waitingLabel}. ${waiting.length === 1 ? 'It uploads' : 'They upload'} automatically; nothing is lost.`}
          accessibilityLiveRegion="polite"
          testID="outbox-row"
        >
          <Feather name="upload-cloud" size={16} color={colors.mutedForeground} />
          <Text variant="bodySm" color="muted" style={{ flex: 1 }}>
            {waitingLabel}. We&apos;ll keep trying.
          </Text>
        </View>
      ) : null}
      {failed.map((item) => (
        <View
          key={item.id}
          style={[styles.outboxFailedRow, { backgroundColor: colors.card, borderRadius: colors.radius.button }]}
          testID="outbox-failed-row"
        >
          <View style={styles.outboxFailedText}>
            <Feather name="alert-circle" size={16} color={colors.accentText} />
            <Text variant="bodySm" style={{ flex: 1 }}>
              {outboxItemLabel(item)} couldn&apos;t upload. It&apos;s still saved on this phone.
            </Text>
          </View>
          <View style={styles.outboxActions}>
            <Button
              variant="secondary"
              size="sm"
              label={busyId === item.id ? 'Retrying...' : 'Retry'}
              onPress={() => void handleRetry(item)}
              disabled={busyId != null}
              style={{ flex: 1 }}
              testID="outbox-retry"
            />
            <Button
              variant="ghost"
              size="sm"
              label="Discard"
              onPress={() => setDiscardItem(item)}
              disabled={busyId != null}
              style={{ flex: 1 }}
              labelStyle={{ color: colors.accentText }}
              testID="outbox-discard"
            />
          </View>
        </View>
      ))}
      {rowError ? (
        <Text variant="caption" color="accentText" accessibilityLiveRegion="polite">
          {rowError}
        </Text>
      ) : null}
      <Modal visible={discardItem != null} onClose={() => setDiscardItem(null)}>
        <Text variant="h2" style={{ marginBottom: 12 }}>Discard Walk?</Text>
        <Text variant="body" color="muted" style={{ marginBottom: 24 }}>
          This deletes the walk from this phone. It won&apos;t be saved to your history or the community map. This can&apos;t be undone.
        </Text>
        <View style={{ gap: 12 }}>
          <Button
            variant="outline"
            label="Discard Walk"
            onPress={() => void confirmDiscard()}
            labelStyle={{ color: colors.accentText }}
            testID="outbox-discard-confirm"
          />
          <Button variant="primary" label="Keep It" onPress={() => setDiscardItem(null)} />
        </View>
      </Modal>
    </View>
  );
}

function CommunityStatsCard() {
  const colors = useColors();
  const { data: stats } = useGetCoverageStats({});

  if (!stats) return null;

  return (
    <Card style={styles.statsCard} testID="community-stats-card">
      <View style={styles.statsHeader}>
        <Feather name="globe" size={16} color={colors.accent} />
        <Text variant="bodySm" weight="semibold">Community Stats</Text>
      </View>
      <View style={styles.cardStats}>
        <View style={styles.stat}>
          <Text variant="h2" maxFontSizeMultiplier={STAT_MAX_FONT_SCALE}>{stats.totalWalks}</Text>
          <Text variant="caption" color="muted" maxFontSizeMultiplier={STAT_MAX_FONT_SCALE}>Walks</Text>
        </View>
        <View style={styles.stat}>
          <Text variant="h2" maxFontSizeMultiplier={STAT_MAX_FONT_SCALE}>{stats.totalWalkers}</Text>
          <Text variant="caption" color="muted" maxFontSizeMultiplier={STAT_MAX_FONT_SCALE}>People</Text>
        </View>
        <View style={styles.stat}>
          <Text variant="h2" maxFontSizeMultiplier={STAT_MAX_FONT_SCALE}>{formatDistance(stats.totalMiles)}</Text>
          <Text variant="caption" color="muted" maxFontSizeMultiplier={STAT_MAX_FONT_SCALE}>Walked</Text>
        </View>
      </View>
    </Card>
  );
}

export default function WalksScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const [tab, setTab] = useState<'community' | 'personal'>('community');
  
  // Each tab is one infinite query, and the list is always derived from its
  // pages. Pull-to-refresh refetches in place, so the list never goes blank
  // even when the server returns exactly the same data as before.
  const communityQuery = useInfiniteQuery({
    queryKey: [...getListCommunityWalksQueryKey(), 'infinite', { limit: PAGE_SIZE }],
    queryFn: ({ pageParam }) => listCommunityWalks({ page: pageParam, limit: PAGE_SIZE }),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.page < last.totalPages ? last.page + 1 : undefined),
  });
  // Shares the getListMyWalksQueryKey() prefix so walk-summary's invalidation
  // after a save still refreshes this list.
  const personalQuery = useInfiniteQuery({
    queryKey: [...getListMyWalksQueryKey(), 'infinite', { limit: PAGE_SIZE }],
    queryFn: ({ pageParam }) => listMyWalks({ page: pageParam, limit: PAGE_SIZE }),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.page < last.totalPages ? last.page + 1 : undefined),
  });

  const communityWalks = useMemo(
    () => dedupeById(communityQuery.data?.pages.flatMap((p) => p.walks) ?? []),
    [communityQuery.data]
  );
  const personalWalks = useMemo(
    () => dedupeById(personalQuery.data?.pages.flatMap((p) => p.walks) ?? []),
    [personalQuery.data]
  );

  const activeQuery = tab === 'community' ? communityQuery : personalQuery;
  const isLoading = activeQuery.isLoading;
  const isError = activeQuery.isError;
  const isFetchingNextPage = activeQuery.isFetchingNextPage;
  const activeWalks: (Walk | CommunityWalk)[] = tab === 'community' ? communityWalks : personalWalks;

  // Only show the pull-to-refresh spinner for a user-started refresh, not for
  // background refetches or Load More.
  const [isRefreshing, setIsRefreshing] = useState(false);
  const handleRefresh = async () => {
    setIsRefreshing(true);
    try {
      await activeQuery.refetch();
    } finally {
      setIsRefreshing(false);
    }
  };

  const retry = () => {
    // A failed Load More only needs the next page; a failed first load or
    // refresh needs a full refetch.
    if (activeQuery.isFetchNextPageError) void activeQuery.fetchNextPage();
    else void activeQuery.refetch();
  };

  const hasMore = !!activeQuery.hasNextPage;

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={[styles.topBar, { paddingTop: insets.top + 16 }]}>
        <Text variant="h1">Walks</Text>
        <View
          style={[styles.segmentedControl, { backgroundColor: colors.secondary }]}
          accessibilityRole="tablist"
        >
          <Button
            variant={tab === 'community' ? 'primary' : 'ghost'}
            size="sm"
            label="All Walks"
            onPress={() => setTab('community')}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === 'community' }}
            style={[{ flex: 1 }, tab !== 'community' && { opacity: 0.7 }]}
          />
          <Button
            variant={tab === 'personal' ? 'primary' : 'ghost'}
            size="sm"
            label="My Walks"
            onPress={() => setTab('personal')}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === 'personal' }}
            style={[{ flex: 1 }, tab !== 'personal' && { opacity: 0.7 }]}
          />
        </View>
        <OutboxRow />
      </View>

      <FlatList<Walk | CommunityWalk>
        data={activeWalks}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.list}
        refreshing={isRefreshing}
        onRefresh={() => { void handleRefresh(); }}
        renderItem={({ item }) => <WalkCard walk={item} isCommunity={tab === 'community'} />}
        ListHeaderComponent={tab === 'community' ? <CommunityStatsCard /> : null}
        ListEmptyComponent={
          isLoading ? (
            <ActivityIndicator size="large" color={colors.accent} style={{ marginTop: 40 }} />
          ) : isError ? (
            <View style={styles.empty}>
              <Text variant="body" color="muted" style={{ textAlign: 'center', marginBottom: 12 }}>
                We couldn&apos;t load walks right now.
              </Text>
              <Button
                variant="secondary"
                label="Try Again"
                onPress={retry}
              />
            </View>
          ) : (
            <View style={styles.empty}>
              <Text variant="body" color="muted">
                {tab === 'community' ? 'No community walks yet.' : 'No saved walks yet.'}
              </Text>
            </View>
          )
        }
        ListFooterComponent={
          isError && activeWalks.length > 0 ? (
            <View style={styles.pageError}>
              <Text variant="bodySm" color="muted" style={{ textAlign: 'center', marginBottom: 12 }}>
                We couldn&apos;t load more walks.
              </Text>
              <Button
                variant="secondary"
                label="Try Again"
                onPress={retry}
              />
            </View>
          ) : hasMore ? (
            <Button
              variant="secondary"
              label={isFetchingNextPage ? 'Loading...' : 'Load More'}
              onPress={() => { void activeQuery.fetchNextPage(); }}
              disabled={isFetchingNextPage}
              style={{ marginTop: 16 }}
            />
          ) : null
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  topBar: {
    paddingHorizontal: 24,
    paddingBottom: 16,
    gap: 16,
  },
  outboxFailedRow: {
    paddingVertical: 12,
    paddingHorizontal: 16,
    gap: 12,
  },
  outboxFailedText: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  outboxActions: {
    flexDirection: 'row',
    gap: 12,
  },
  outboxRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 12,
    paddingHorizontal: 16,
  },
  segmentedControl: {
    flexDirection: 'row',
    padding: 4,
    borderRadius: 16,
  },
  list: {
    paddingHorizontal: 24,
    paddingBottom: 120,
    gap: 12,
  },
  card: {
    padding: 20,
  },
  statsCard: {
    padding: 20,
    marginBottom: 4,
  },
  statsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 16,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  partyBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 12,
    gap: 4,
  },
  cardStats: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  stat: {
    flex: 1,
  },
  empty: {
    alignItems: 'center',
    paddingTop: 60,
  },
  pageError: {
    alignItems: 'center',
    marginTop: 16,
  },
});
