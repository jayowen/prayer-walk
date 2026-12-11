import React, { useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import {
  getListMyStoriesQueryKey,
  getListStoriesQueryKey,
  listStories,
  useBlockStoryAuthor,
  useDeleteStory,
  useGetCurrentUser,
  useListMyStories,
  useReportStory,
  type MyStory,
  type Story,
} from '@workspace/api-client-react';
import { useColors } from '@/hooks/useColors';
import { Text } from '@/components/Text';
import { Card } from '@/components/Card';
import { Button } from '@/components/Button';
import { Modal } from '@/components/Modal';
import { formatRelativeDate } from '@/lib/walk-format';
import { REPORT_REASONS, formatSharedMonth, storyStatusLabel } from '@/lib/stories';

const PAGE_SIZE = 20;

type Tab = 'all' | 'campus' | 'mine';

function dedupeById<T extends { id: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  return items.filter((item) => (seen.has(item.id) ? false : (seen.add(item.id), true)));
}

function StoryCard({ story, onMore }: { story: Story; onMore: (story: Story) => void }) {
  const colors = useColors();
  return (
    <Card style={styles.card}>
      <Text variant="body" style={{ marginBottom: 12 }}>{story.body}</Text>
      <View style={styles.cardFooter}>
        <Text variant="caption" color="muted" style={{ flex: 1 }}>
          {story.authorLabel}
          {story.campusName ? ` · ${story.campusName}` : ''}
          {` · ${formatSharedMonth(story.sharedMonth)}`}
        </Text>
        <Pressable
          onPress={() => onMore(story)}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel="Report or block"
          testID="story-more"
        >
          <Feather name="more-horizontal" size={20} color={colors.mutedForeground} />
        </Pressable>
      </View>
    </Card>
  );
}

function MyStoryCard({ story, onDelete }: { story: MyStory; onDelete: (story: MyStory) => void }) {
  const colors = useColors();
  return (
    <Card style={styles.card}>
      <View style={styles.cardFooter}>
        <View style={[styles.statusPill, { backgroundColor: colors.secondary }]}>
          <Text variant="caption" weight="medium">{storyStatusLabel(story.status)}</Text>
        </View>
        <Text variant="caption" color="muted">{formatRelativeDate(story.createdAt)}</Text>
      </View>
      <Text variant="body" style={{ marginVertical: 12 }}>{story.body}</Text>
      {story.status === 'declined' ? (
        <Text variant="bodySm" color="muted" style={{ marginBottom: 12 }}>
          Staff didn&apos;t share this one. Only you can see it.
        </Text>
      ) : null}
      <Button
        variant="ghost"
        size="sm"
        label="Delete"
        onPress={() => onDelete(story)}
        labelStyle={{ color: colors.accentText }}
        style={{ alignSelf: 'flex-start' }}
      />
    </Card>
  );
}

export default function StoriesScreen() {
  const colors = useColors();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const { data: user } = useGetCurrentUser();
  const campusId = user?.campusId ?? null;
  const [tab, setTab] = useState<Tab>('all');

  const feedParams = tab === 'campus' && campusId ? { campusId } : {};
  const feedQuery = useInfiniteQuery({
    queryKey: [...getListStoriesQueryKey(), 'infinite', { limit: PAGE_SIZE, ...feedParams }],
    queryFn: ({ pageParam }) => listStories({ page: pageParam, limit: PAGE_SIZE, ...feedParams }),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.page < last.totalPages ? last.page + 1 : undefined),
    enabled: tab !== 'mine',
  });
  const mineQuery = useListMyStories({ query: { enabled: tab === 'mine', queryKey: getListMyStoriesQueryKey() } });

  const stories = useMemo(
    () => dedupeById(feedQuery.data?.pages.flatMap((p) => p.stories) ?? []),
    [feedQuery.data],
  );

  const [menuStory, setMenuStory] = useState<Story | null>(null);
  const [menuStep, setMenuStep] = useState<'menu' | 'report' | 'block' | 'done'>('menu');
  const [menuDoneText, setMenuDoneText] = useState('');
  const [menuError, setMenuError] = useState<string | null>(null);
  const [deleteStory, setDeleteStory] = useState<MyStory | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const reportStory = useReportStory();
  const blockAuthor = useBlockStoryAuthor();
  const removeStory = useDeleteStory();

  const openMenu = (story: Story) => {
    setMenuStory(story);
    setMenuStep('menu');
    setMenuError(null);
  };
  const closeMenu = () => setMenuStory(null);

  const refreshFeed = () => queryClient.invalidateQueries({ queryKey: getListStoriesQueryKey() });

  const report = async (reason: (typeof REPORT_REASONS)[number]['value']) => {
    if (!menuStory) return;
    setMenuError(null);
    try {
      await reportStory.mutateAsync({ id: menuStory.id, data: { reason } });
      setMenuDoneText('Thanks for letting us know. This story is hidden until our staff review it.');
      setMenuStep('done');
      void refreshFeed();
    } catch {
      setMenuError("We couldn't send the report. Please try again.");
    }
  };

  const block = async () => {
    if (!menuStory) return;
    setMenuError(null);
    try {
      await blockAuthor.mutateAsync({ id: menuStory.id });
      setMenuDoneText("You won't see stories from this person anymore. You can undo this in Profile.");
      setMenuStep('done');
      void refreshFeed();
    } catch {
      setMenuError("We couldn't block this person. Please try again.");
    }
  };

  const confirmDelete = async () => {
    if (!deleteStory) return;
    try {
      await removeStory.mutateAsync({ id: deleteStory.id });
      void queryClient.invalidateQueries({ queryKey: getListMyStoriesQueryKey() });
      void refreshFeed();
    } finally {
      setDeleteStory(null);
    }
  };

  const handleRefresh = async () => {
    setIsRefreshing(true);
    try {
      if (tab === 'mine') await mineQuery.refetch();
      else await feedQuery.refetch();
    } finally {
      setIsRefreshing(false);
    }
  };

  const tabs: Array<{ key: Tab; label: string }> = [
    { key: 'all', label: 'All' },
    ...(campusId ? [{ key: 'campus' as const, label: 'Campus' }] : []),
    { key: 'mine', label: 'Mine' },
  ];

  const isLoading = tab === 'mine' ? mineQuery.isLoading : feedQuery.isLoading;
  const isError = tab === 'mine' ? mineQuery.isError : feedQuery.isError;

  const empty = isLoading ? (
    <ActivityIndicator size="large" color={colors.accent} style={{ marginTop: 40 }} />
  ) : isError ? (
    <View style={styles.empty}>
      <Text variant="body" color="muted" style={{ textAlign: 'center', marginBottom: 12 }}>
        We couldn&apos;t load stories right now.
      </Text>
      <Button variant="secondary" label="Try Again" onPress={() => void handleRefresh()} />
    </View>
  ) : (
    <View style={styles.empty}>
      <Text variant="body" color="muted" style={{ textAlign: 'center' }}>
        {tab === 'mine'
          ? "You haven't shared a story yet."
          : 'No stories yet. Be the first to share what God did on your walk.'}
      </Text>
    </View>
  );

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={[styles.topBar, { paddingTop: insets.top + 16 }]}>
        <View style={styles.titleRow}>
          <Text variant="h1">Stories</Text>
          <Button
            variant="primary"
            size="sm"
            label="Share a Story"
            onPress={() => router.push('/share-story')}
            testID="share-story-button"
          />
        </View>
        <View style={[styles.segmentedControl, { backgroundColor: colors.secondary }]} accessibilityRole="tablist">
          {tabs.map((t) => (
            <Button
              key={t.key}
              variant={tab === t.key ? 'primary' : 'ghost'}
              size="sm"
              label={t.label}
              onPress={() => setTab(t.key)}
              accessibilityRole="tab"
              accessibilityState={{ selected: tab === t.key }}
              style={[{ flex: 1 }, tab !== t.key && { opacity: 0.7 }]}
            />
          ))}
        </View>
      </View>

      {tab === 'mine' ? (
        <FlatList<MyStory>
          data={mineQuery.data ?? []}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.list}
          refreshing={isRefreshing}
          onRefresh={() => void handleRefresh()}
          renderItem={({ item }) => <MyStoryCard story={item} onDelete={setDeleteStory} />}
          ListEmptyComponent={empty}
        />
      ) : (
        <FlatList<Story>
          data={stories}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.list}
          refreshing={isRefreshing}
          onRefresh={() => void handleRefresh()}
          renderItem={({ item }) => <StoryCard story={item} onMore={openMenu} />}
          ListEmptyComponent={empty}
          ListFooterComponent={
            feedQuery.hasNextPage ? (
              <Button
                variant="secondary"
                label={feedQuery.isFetchingNextPage ? 'Loading...' : 'Load More'}
                onPress={() => void feedQuery.fetchNextPage()}
                disabled={feedQuery.isFetchingNextPage}
                style={{ marginTop: 16 }}
              />
            ) : null
          }
        />
      )}

      <Modal visible={menuStory != null} onClose={closeMenu}>
        {menuStep === 'menu' ? (
          <>
            <Text variant="h2" style={{ marginBottom: 16 }}>This Story</Text>
            <View style={{ gap: 12 }}>
              <Button variant="outline" label="Report Story" onPress={() => setMenuStep('report')} testID="story-report" />
              <Button variant="outline" label="Block This Person" onPress={() => setMenuStep('block')} testID="story-block" />
              <Button variant="primary" label="Cancel" onPress={closeMenu} />
            </View>
          </>
        ) : menuStep === 'report' ? (
          <>
            <Text variant="h2" style={{ marginBottom: 8 }}>Report Story</Text>
            <Text variant="body" color="muted" style={{ marginBottom: 16 }}>
              It will be hidden until our staff review it. What&apos;s wrong with it?
            </Text>
            <View style={{ gap: 10 }}>
              {REPORT_REASONS.map((r) => (
                <Button
                  key={r.value}
                  variant="outline"
                  label={r.label}
                  disabled={reportStory.isPending}
                  onPress={() => void report(r.value)}
                />
              ))}
              <Button variant="ghost" label="Cancel" onPress={closeMenu} />
            </View>
          </>
        ) : menuStep === 'block' ? (
          <>
            <Text variant="h2" style={{ marginBottom: 8 }}>Block This Person?</Text>
            <Text variant="body" color="muted" style={{ marginBottom: 16 }}>
              You won&apos;t see any of their stories. They won&apos;t be told.
            </Text>
            <View style={{ gap: 12 }}>
              <Button
                variant="outline"
                label="Block"
                disabled={blockAuthor.isPending}
                onPress={() => void block()}
                labelStyle={{ color: colors.accentText }}
              />
              <Button variant="primary" label="Cancel" onPress={closeMenu} />
            </View>
          </>
        ) : (
          <>
            <Text variant="h2" style={{ marginBottom: 12 }}>Done</Text>
            <Text variant="body" color="muted" style={{ marginBottom: 24 }}>{menuDoneText}</Text>
            <Button variant="primary" label="OK" onPress={closeMenu} />
          </>
        )}
        {menuError ? (
          <Text variant="bodySm" color="accentText" style={{ marginTop: 12 }}>{menuError}</Text>
        ) : null}
      </Modal>

      <Modal visible={deleteStory != null} onClose={() => setDeleteStory(null)}>
        <Text variant="h2" style={{ marginBottom: 12 }}>Delete Story?</Text>
        <Text variant="body" color="muted" style={{ marginBottom: 24 }}>
          This removes your story from the app for good.
        </Text>
        <View style={{ gap: 12 }}>
          <Button
            variant="outline"
            label="Delete"
            onPress={() => void confirmDelete()}
            disabled={removeStory.isPending}
            labelStyle={{ color: colors.accentText }}
          />
          <Button variant="primary" label="Keep It" onPress={() => setDeleteStory(null)} />
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  topBar: { paddingHorizontal: 24, paddingBottom: 16, gap: 16 },
  titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  segmentedControl: { flexDirection: 'row', padding: 4, borderRadius: 16 },
  list: { paddingHorizontal: 24, paddingBottom: 120, gap: 12 },
  card: { padding: 20 },
  cardFooter: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  statusPill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12 },
  empty: { alignItems: 'center', paddingTop: 60, paddingHorizontal: 12 },
});
