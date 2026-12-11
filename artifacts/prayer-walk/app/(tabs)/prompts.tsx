import React, { useState, useCallback } from 'react';
import { StyleSheet, View, ScrollView } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import * as Linking from 'expo-linking';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColors } from '@/hooks/useColors';
import { Text } from '@/components/Text';
import { Pill } from '@/components/Pill';
import { Button } from '@/components/Button';
import { BIBLE_PASSAGES, PASSAGE_THEMES } from '@/lib/prompts';
import { PASSAGE_COPYRIGHT, PASSAGE_TEXT, PASSAGE_TRANSLATION } from '@/lib/passage-text';
import { hasRecording, useReadAloud } from '@/lib/use-read-aloud';
import { churchConfig } from '@workspace/church-config';
import { Feather } from '@expo/vector-icons';

export default function PromptsScreen() {
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const [selectedTheme, setSelectedTheme] = useState<string | null>(null);
  // Holds the passage id, which is also the key into PASSAGE_TEXT.
  const [selectedPassageId, setSelectedPassageId] = useState<string | null>(null);
  const { isSpeaking, speak, stop } = useReadAloud();

  const filteredPassages = selectedTheme
    ? BIBLE_PASSAGES.filter((p) => p.theme === selectedTheme)
    : BIBLE_PASSAGES;

  // Passage text ships with the app rather than coming from a third-party API:
  // members read these while walking, often with poor signal, and the reader
  // must never fail because a remote service is down or rate-limiting.
  const passageText = selectedPassageId ? PASSAGE_TEXT[selectedPassageId] : undefined;

  // Tabs stay mounted when the member switches away, so an unmount cleanup
  // alone would let read-aloud keep playing over the map. Stop on blur too.
  useFocusEffect(
    useCallback(() => {
      return () => stop();
    }, [stop])
  );

  const toggleSpeech = () => {
    if (isSpeaking) {
      stop();
    } else if (selectedPassageId) {
      speak('passage', selectedPassageId);
    }
  };

  const handleBack = () => {
    stop();
    setSelectedPassageId(null);
  };

  if (selectedPassageId) {
    const passageMeta = BIBLE_PASSAGES.find((p) => p.id === selectedPassageId);

    return (
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <View style={[styles.header, { paddingTop: insets.top + 8, borderBottomColor: colors.border }]}>
          <Button variant="ghost" size="icon" onPress={handleBack} accessibilityLabel="Back">
            <Feather name="arrow-left" size={24} color={colors.foreground} />
          </Button>
          <Text variant="h3" style={styles.headerTitle}>{passageMeta ? `${passageMeta.ref} ${churchConfig.scripture.abbreviation}` : ''}</Text>
          <View style={{ width: 44 }} />
        </View>

        <ScrollView contentContainerStyle={styles.readerContent}>
          <View style={styles.readerHeader}>
            <Text variant="h2" style={{ flex: 1, marginRight: 12 }}>{passageMeta?.title}</Text>
            {hasRecording('passage', selectedPassageId) && (
              <Button
                variant="secondary"
                size="icon"
                onPress={toggleSpeech}
                style={{ borderRadius: colors.radius.full }}
                accessibilityLabel={isSpeaking ? "Stop reading" : "Read aloud"}
              >
                <Feather name={isSpeaking ? "square" : "volume-2"} size={20} color={colors.foreground} />
              </Button>
            )}
          </View>
          <Text variant="body" style={styles.passageText}>
            {(passageText ?? '').replace(/\n\s*\n/g, '\n\n')}
          </Text>
          <Text variant="caption" color="muted" style={styles.translationNote}>
            {PASSAGE_TRANSLATION}
          </Text>
          <Text variant="caption" color="muted" style={{ marginTop: 8 }}>
            {PASSAGE_COPYRIGHT}
          </Text>
          {churchConfig.scripture.url ? (
            <Text
              variant="caption"
              color="accentText"
              weight="medium"
              style={{ marginTop: 8 }}
              accessibilityRole="link"
              onPress={() => { Linking.openURL(churchConfig.scripture.url).catch(() => {}); }}
            >
              {churchConfig.scripture.url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')}
            </Text>
          ) : null}
        </ScrollView>
      </View>
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={[styles.topBar, { paddingTop: insets.top + 16 }]}>
        <Text variant="h2">Passages</Text>
      </View>
      <View style={styles.filtersWrapper}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters}>
          <Pill
            label="All"
            isActive={selectedTheme === null}
            onPress={() => setSelectedTheme(null)}
          />
          {PASSAGE_THEMES.map((theme) => (
            <Pill
              key={theme}
              label={theme}
              isActive={selectedTheme === theme}
              onPress={() => setSelectedTheme(theme)}
            />
          ))}
        </ScrollView>
      </View>
      <ScrollView contentContainerStyle={styles.list}>
        <Button
          variant="secondary"
          style={styles.card}
          testID="open-guide"
          accessibilityLabel="Prayer Walk Guide"
          onPress={() => { stop(); router.push('/guide'); }}
        >
          <View style={styles.cardContent}>
            <Text variant="h3" style={styles.cardTitle}>Prayer Walk Guide</Text>
            <Text variant="bodySm" color="muted">What it is, how to do it, and what to pray</Text>
          </View>
          <Feather name="chevron-right" size={20} color={colors.mutedForeground} />
        </Button>
        {filteredPassages.map((p) => (
          <Button
            key={p.id}
            variant="secondary"
            style={styles.card}
            onPress={() => setSelectedPassageId(p.id)}
          >
            <View style={styles.cardContent}>
              <Text variant="caption" color="accentText" style={styles.cardTheme}>{p.theme.toUpperCase()}</Text>
              <Text variant="h3" style={styles.cardTitle}>{p.title}</Text>
              <Text variant="bodySm" color="muted">{p.ref}</Text>
            </View>
            <Feather name="chevron-right" size={20} color={colors.mutedForeground} />
          </Button>
        ))}
      </ScrollView>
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
  },
  filtersWrapper: {
    marginBottom: 16,
  },
  filters: {
    paddingHorizontal: 24,
    gap: 8,
  },
  list: {
    paddingHorizontal: 24,
    paddingBottom: 120,
    gap: 12,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 20,
  },
  cardContent: {
    flex: 1,
  },
  cardTheme: {
    letterSpacing: 1,
    marginBottom: 4,
  },
  cardTitle: {
    marginBottom: 4,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: 12,
    paddingHorizontal: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerTitle: {
    flex: 1,
    textAlign: 'center',
  },
  readerContent: {
    padding: 24,
    paddingBottom: 120,
  },
  readerHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: 24,
  },
  passageText: {
    fontSize: 18,
    lineHeight: 28,
  },
  translationNote: {
    marginTop: 32,
  },
});
