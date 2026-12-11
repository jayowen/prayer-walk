import React, { useEffect, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Switch, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import {
  getListMyStoriesQueryKey,
  useCreateStory,
  useGetCurrentUser,
} from '@workspace/api-client-react';
import { useColors } from '@/hooks/useColors';
import { Text } from '@/components/Text';
import { Button } from '@/components/Button';
import { Card } from '@/components/Card';
import { Modal } from '@/components/Modal';
import { KeyboardAwareScrollViewCompat } from '@/components/KeyboardAwareScrollViewCompat';
import {
  MAX_STORY_LENGTH,
  STORY_GUIDELINES,
  STORY_GUIDELINES_VERSION,
  acceptStoryGuidelines,
  firstName,
  hasAcceptedStoryGuidelines,
} from '@/lib/stories';

function errorMessage(err: unknown): string {
  const status =
    err && typeof err === 'object' && 'status' in err ? Number((err as { status: unknown }).status) : 0;
  const data = err && typeof err === 'object' && 'data' in err ? (err as { data: unknown }).data : null;
  const serverMessage =
    data && typeof data === 'object' && 'message' in data ? String((data as { message: unknown }).message) : null;
  if (status === 429 || status === 400) return serverMessage ?? "We couldn't share this story.";
  if (status === 0) return "You're offline. Please try again when you have a connection.";
  return "We couldn't share this story right now. Please try again.";
}

export default function ShareStoryScreen() {
  const colors = useColors();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const { data: user } = useGetCurrentUser();
  const name = firstName(user?.name);

  const [accepted, setAccepted] = useState<boolean | null>(null);
  const [agreeChecked, setAgreeChecked] = useState(false);
  const [body, setBody] = useState('');
  const [showName, setShowName] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    void hasAcceptedStoryGuidelines().then(setAccepted);
  }, []);

  const createStory = useCreateStory();
  const trimmed = body.trim();
  const canSubmit = trimmed.length > 0 && !createStory.isPending;

  const submit = async () => {
    setError(null);
    try {
      await createStory.mutateAsync({
        data: {
          body: trimmed,
          showName: showName && name != null,
          guidelinesVersion: STORY_GUIDELINES_VERSION,
        },
      });
      void queryClient.invalidateQueries({ queryKey: getListMyStoriesQueryKey() });
      setDone(true);
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const accept = async () => {
    await acceptStoryGuidelines().catch(() => {});
    setAccepted(true);
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <View
        style={[
          styles.header,
          { borderBottomColor: colors.border },
          Platform.OS === 'android' && { paddingTop: insets.top + 12 },
        ]}
      >
        <Button variant="ghost" size="icon" onPress={() => router.back()} accessibilityLabel="Close">
          <Feather name="x" size={24} color={colors.foreground} />
        </Button>
        <Text variant="h3" style={styles.headerTitle}>Share a Story</Text>
        <View style={{ width: 44 }} />
      </View>

      {accepted === false ? (
        <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}>
          <Text variant="h2" style={{ marginBottom: 8 }}>Story Guidelines</Text>
          <Text variant="body" color="muted" style={{ marginBottom: 20 }}>
            Stories help our church see what God is doing through prayer walks. Before you share, please read these.
          </Text>
          {STORY_GUIDELINES.map((line) => (
            <View key={line} style={styles.guideline}>
              <Feather name="check" size={16} color={colors.accentText} style={{ marginTop: 3 }} />
              <Text variant="body" style={{ flex: 1 }}>{line}</Text>
            </View>
          ))}
          <Pressable
            onPress={() => setAgreeChecked((v) => !v)}
            style={styles.agreeRow}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: agreeChecked }}
            testID="story-guidelines-agree"
          >
            <View
              style={[
                styles.checkbox,
                { borderColor: colors.border },
                agreeChecked && { backgroundColor: colors.accent, borderColor: colors.accent },
              ]}
            >
              {agreeChecked ? <Feather name="check" size={14} color={colors.accentForeground} /> : null}
            </View>
            <Text variant="body" style={{ flex: 1 }}>
              I agree to these guidelines. I understand there is no place in Stories for objectionable content or abuse.
            </Text>
          </Pressable>
          <Button
            variant="primary"
            label="Continue"
            disabled={!agreeChecked}
            onPress={() => void accept()}
            style={{ marginTop: 24, opacity: agreeChecked ? 1 : 0.5 }}
            testID="story-guidelines-continue"
          />
        </ScrollView>
      ) : accepted ? (
        <>
          <KeyboardAwareScrollViewCompat
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
            bottomOffset={24}
          >
            <Text variant="body" color="muted" style={{ marginBottom: 16 }}>
              What did God do on your walk? Staff read every story before it appears in Stories.
            </Text>
            <TextInput
              style={[
                styles.input,
                { backgroundColor: colors.card, color: colors.foreground, borderColor: colors.border },
              ]}
              multiline
              placeholder="A prayer answered, a neighbor you met, something you sensed..."
              placeholderTextColor={colors.mutedForeground}
              accessibilityLabel="Your story"
              value={body}
              onChangeText={setBody}
              maxLength={MAX_STORY_LENGTH}
              textAlignVertical="top"
              testID="story-body-input"
            />
            <Text variant="caption" color="muted" style={{ textAlign: 'right', marginTop: 6 }}>
              {body.length} / {MAX_STORY_LENGTH}
            </Text>

            <Card style={styles.nameCard}>
              <View style={{ flex: 1 }}>
                <Text variant="body" weight="medium">
                  {name ? `Show my first name (${name})` : 'Show my first name'}
                </Text>
                <Text variant="bodySm" color="muted">
                  {name
                    ? `Off, it says "A walker". Your campus and the month are shown either way.`
                    : 'Add your name in Profile to use this. For now it will say "A walker".'}
                </Text>
              </View>
              <Switch
                value={showName && name != null}
                onValueChange={setShowName}
                disabled={name == null}
                trackColor={{ true: colors.accent, false: colors.secondary }}
                accessibilityLabel="Show my first name"
              />
            </Card>

            {error ? (
              <Text variant="bodySm" color="accentText" style={{ marginTop: 16 }} accessibilityLiveRegion="polite">
                {error}
              </Text>
            ) : null}
          </KeyboardAwareScrollViewCompat>
          <View
            style={[
              styles.footer,
              { borderTopColor: colors.border, paddingBottom: insets.bottom + 16 },
            ]}
          >
            <Button
              variant="primary"
              label={createStory.isPending ? 'Sharing...' : 'Share for Review'}
              onPress={() => void submit()}
              disabled={!canSubmit}
              style={{ opacity: canSubmit ? 1 : 0.5 }}
              testID="story-submit"
            />
          </View>
        </>
      ) : null}

      <Modal visible={done} onClose={() => router.back()}>
        <Text variant="h2" style={{ marginBottom: 12 }}>Thank You</Text>
        <Text variant="body" color="muted" style={{ marginBottom: 24 }}>
          Your story is with our staff. Once they review it, it will show in Stories. You can see its status under My Stories.
        </Text>
        <Button variant="primary" label="Done" onPress={() => router.back()} />
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerTitle: { flex: 1, textAlign: 'center' },
  content: { padding: 24 },
  guideline: { flexDirection: 'row', gap: 12, marginBottom: 14 },
  agreeRow: { flexDirection: 'row', gap: 12, alignItems: 'flex-start', marginTop: 12 },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  input: {
    minHeight: 180,
    borderRadius: 12,
    borderWidth: 1,
    padding: 16,
    fontSize: 16,
    fontFamily: 'Inter_400Regular',
  },
  nameCard: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, marginTop: 20 },
  footer: { paddingHorizontal: 24, paddingTop: 16, borderTopWidth: StyleSheet.hairlineWidth },
});
