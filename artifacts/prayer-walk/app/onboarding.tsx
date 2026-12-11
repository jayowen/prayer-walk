import React, { useState } from 'react';
import { View, StyleSheet, ScrollView, Platform, ActivityIndicator } from 'react-native';
import { useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  useListCampuses,
  useUpdateCurrentUser,
  getGetCurrentUserQueryKey,
} from '@workspace/api-client-react';
import { useColors } from '@/hooks/useColors';
import { Text } from '@/components/Text';
import { Button } from '@/components/Button';
import { Card } from '@/components/Card';
import { Feather } from '@expo/vector-icons';
import { churchConfig } from '@workspace/church-config';

// A campus with no map coordinates (such as "Online") is where people who live
// far from every campus belong. Named in the hint below when there is one.
const ANYWHERE_CAMPUS = churchConfig.campuses.find(
  (campus) => typeof campus.latitude !== 'number',
);

export default function OnboardingScreen() {
  const colors = useColors();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { data: campuses, isLoading, isError, refetch, isRefetching } = useListCampuses();
  const queryClient = useQueryClient();
  const updateProfile = useUpdateCurrentUser();
  const [selectedCampus, setSelectedCampus] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  // The campus list comes from the server. If it can't be reached the screen
  // must say so and offer a retry. Never leave the member on a blank list
  // with a permanently disabled Continue button.
  const loadFailed = isError || (!isLoading && !isRefetching && (campuses?.length ?? 0) === 0);

  const handleSave = () => {
    if (!selectedCampus) return;
    setSaveError(null);
    updateProfile.mutate(
      { data: { campusId: selectedCampus } },
      {
        onSuccess: (updatedUser) => {
          queryClient.setQueryData(getGetCurrentUserQueryKey(), updatedUser);
          queryClient.invalidateQueries({ queryKey: getGetCurrentUserQueryKey() });
          router.replace('/(tabs)' as const);
        },
        onError: () => {
          setSaveError(
            "We couldn't save your campus. Check your connection and try again."
          );
        },
      }
    );
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <ScrollView contentContainerStyle={[styles.content, { paddingTop: insets.top + 32 }]}>
        <Text variant="h3" style={styles.sectionTitle}>
          Which campus do you attend?
        </Text>
        <Text variant="bodySm" color="muted" style={{ marginBottom: 16 }}>
          This helps us see where the church is praying.
          {ANYWHERE_CAMPUS ? ` Anywhere else in the world? Choose ${ANYWHERE_CAMPUS.name}.` : ''}
        </Text>

        {isLoading || isRefetching ? (
          <View style={styles.centered}>
            <ActivityIndicator size="large" color={colors.accent} />
          </View>
        ) : loadFailed ? (
          <Card style={styles.errorCard}>
            <Text variant="body" weight="medium" style={{ marginBottom: 8 }}>
              We couldn&apos;t load the campus list
            </Text>
            <Text variant="bodySm" color="muted" style={{ marginBottom: 20 }}>
              This needs an internet connection. Check your signal or Wi-Fi and
              try again.
            </Text>
            <Button label="Try Again" onPress={() => refetch()} testID="onboarding-retry" />
          </Card>
        ) : (
          <View style={styles.campusList}>
            {campuses?.map((c) => (
              <Button
                key={c.id}
                variant={selectedCampus === c.id ? 'primary' : 'secondary'}
                label={c.name}
                onPress={() => setSelectedCampus(c.id)}
                style={{ justifyContent: 'flex-start', paddingHorizontal: 20 }}
              />
            ))}
          </View>
        )}
      </ScrollView>

      <View style={[styles.footer, { backgroundColor: colors.background, borderTopColor: colors.border }]}>
        {saveError ? (
          <Text variant="bodySm" style={{ color: colors.accentText, marginBottom: 12, textAlign: 'center' }}>
            {saveError}
          </Text>
        ) : null}
        <Button
          label={updateProfile.isPending ? "Saving..." : "Continue"}
          disabled={!selectedCampus || updateProfile.isPending}
          onPress={handleSave}
          size="lg"
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    padding: 24,
    paddingBottom: 120,
  },
  sectionTitle: {
    marginBottom: 4,
  },
  campusList: {
    gap: 12,
  },
  centered: {
    paddingTop: 40,
    alignItems: 'center',
  },
  errorCard: {
    padding: 20,
  },
  footer: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    padding: 24,
    paddingBottom: Platform.OS === 'ios' ? 40 : 24,
    borderTopWidth: 1,
  },
});
