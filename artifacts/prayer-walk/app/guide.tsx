import React from 'react';
import { StyleSheet, View, ScrollView, Platform } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { Text } from '@/components/Text';
import { Button } from '@/components/Button';
import { churchConfig } from '@workspace/church-config';
import { GUIDE } from '@/lib/guide-content';
import { PRAYER_PROMPTS } from '@/lib/prompts';

// The Prayer Walking Guide (content/guide.json), matching GuideView in the
// iPhone app.
const GOLD = '#C9A87C';
const GOLD_REF = 'rgba(201, 168, 124, 0.8)';

function Heading({ children }: { children: string }) {
  return (
    <Text variant="h2" accessibilityRole="header" style={styles.heading}>
      {children}
    </Text>
  );
}

function Paragraph({ children }: { children: string }) {
  return <Text style={styles.paragraph}>{children}</Text>;
}

export default function GuideScreen() {
  const colors = useColors();
  const router = useRouter();
  const insets = useSafeAreaInsets();

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={[styles.header, Platform.OS === 'android' && { paddingTop: insets.top + 8 }]}>
        <Button variant="ghost" size="icon" onPress={() => router.back()} accessibilityLabel="Close">
          <Feather name="x" size={24} color={colors.foreground} />
        </Button>
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <Text variant="h1" accessibilityRole="header" style={{ marginBottom: 24 }}>
          {GUIDE.title}
        </Text>

        <Heading>What is prayer walking?</Heading>
        <View style={{ marginBottom: 16 }} accessible>
          <Text style={styles.verse}>&ldquo;{GUIDE.verse}&rdquo;</Text>
          <Text variant="caption" weight="medium" style={styles.verseRef}>
            {`${GUIDE.verseRef} ${churchConfig.scripture.abbreviation}`.toUpperCase()}
          </Text>
        </View>
        <Paragraph>{GUIDE.promise}</Paragraph>
        <Paragraph>{GUIDE.intro}</Paragraph>

        <Heading>How do I prayer walk?</Heading>
        <Paragraph>{GUIDE.appLine}</Paragraph>
        <Text weight="medium" style={{ marginBottom: 12 }}>
          Then pick the kind of walk that fits you
        </Text>
        {GUIDE.walks.map((w) => (
          <View key={w.name} style={[styles.walkCard, { backgroundColor: colors.card }]} accessible>
            <Text weight="semibold" style={{ marginBottom: 4 }}>{w.name}</Text>
            <Text variant="bodySm" color="muted">{w.text}</Text>
          </View>
        ))}

        <Heading>What do I pray?</Heading>
        <Paragraph>{GUIDE.whatToPray}</Paragraph>
        <Text weight="medium" style={{ marginBottom: 12 }}>
          Topics to pray through as you walk
        </Text>
        {PRAYER_PROMPTS.map((p) => (
          <View key={p.id} style={{ marginBottom: 16 }} accessible>
            <Text weight="semibold" style={{ marginBottom: 4 }}>{p.title}</Text>
            <Text variant="bodySm" color="muted">{p.body}</Text>
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    paddingHorizontal: 8,
    paddingTop: Platform.OS === 'ios' ? 8 : 24,
  },
  content: { paddingHorizontal: 24, paddingBottom: 48 },
  heading: { marginTop: 16, marginBottom: 16 },
  paragraph: { marginBottom: 16 },
  verse: { color: GOLD, fontSize: 18, lineHeight: 28, fontStyle: 'italic', marginBottom: 8 },
  verseRef: { color: GOLD_REF, letterSpacing: 1 },
  walkCard: { padding: 16, borderRadius: 16, marginBottom: 12 },
});
