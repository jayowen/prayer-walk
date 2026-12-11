import React, { useState } from 'react';
import { StyleSheet, View, ScrollView, TextInput } from 'react-native';
import { useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import {
  useGetWalkStats,
  useGetCurrentUser,
  useUpdateCurrentUser,
  useListCampuses,
  deleteCurrentUser,
  getCurrentUser,
  getGetCurrentUserQueryKey,
  getListStoriesQueryKey,
  useClearStoryBlocks,
} from '@workspace/api-client-react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColors } from '@/hooks/useColors';
import { Text } from '@/components/Text';
import { Card } from '@/components/Card';
import { Button } from '@/components/Button';
import { Sheet } from '@/components/Sheet';
import { Modal } from '@/components/Modal';
import { Feather } from '@expo/vector-icons';
import { clearDeviceId } from '@/lib/device-id';
import { clearRegistrationStatus } from '@/lib/registration';
import { useWalkStore, suspendWalkUploads, resumeWalkUploads } from '@/lib/state/walk-store';
import { checkAccountDeleted } from '@/lib/account-deletion';
import { KeyboardAwareScrollViewCompat } from '@/components/KeyboardAwareScrollViewCompat';
import {
  BIRTH_DATE_ERRORS,
  UNDERAGE_MESSAGE,
  checkBirthDateInput,
  formatBirthDateInput,
  isAgeGateBlocked,
  isUnderageError,
  markAgeGateBlocked,
} from '@/lib/age-gate';
import { EMAIL_RE, formatPhone, isValidPostalCode, normalizePostalCode, phoneError } from '@/lib/contact-format';
import { distanceUnitLabel, milesToDisplay } from '@/lib/units';

type ProfileField = 'birthDate' | 'email' | 'phone' | 'zip';

// Stat values sit two to a row; past this they wrap or clip.
const STAT_MAX_FONT_SCALE = 1.4;

function StatCard({ value, label }: { value: string | number; label: string }) {
  return (
    <Card style={styles.statCard} accessible accessibilityLabel={`${label}: ${value}`}>
      <Text variant="h2" color="accentText" maxFontSizeMultiplier={STAT_MAX_FONT_SCALE}>
        {value}
      </Text>
      <Text variant="caption" color="muted" maxFontSizeMultiplier={STAT_MAX_FONT_SCALE}>
        {label}
      </Text>
    </Card>
  );
}

export default function ProfileScreen() {
  const colors = useColors();
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const { data: user } = useGetCurrentUser();
  const tzOffset = -new Date().getTimezoneOffset();
  const { data: stats } = useGetWalkStats({ tzOffsetMinutes: tzOffset });
  const { data: campuses } = useListCampuses();
  const updateProfile = useUpdateCurrentUser();
  // Set before anything is awaited so the button reads "Deleting..." at once.
  const [isDeleting, setIsDeleting] = useState(false);
  const queryClient = useQueryClient();

  const [editProfileOpen, setEditProfileOpen] = useState(false);
  const [campusPickerOpen, setCampusPickerOpen] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [unblockOpen, setUnblockOpen] = useState(false);
  const [unblockDone, setUnblockDone] = useState(false);
  const clearBlocks = useClearStoryBlocks();
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);
  // Which input the validation error belongs to, so VoiceOver reads it on that
  // field only. Null for a save failure, which belongs to the whole form.
  const [profileErrorField, setProfileErrorField] = useState<ProfileField | null>(null);
  const fieldError = (field: ProfileField) =>
    profileErrorField === field ? profileError ?? undefined : undefined;
  const [campusError, setCampusError] = useState<string | null>(null);

  const finishDeletion = async () => {
    // Wipe local identity and ALL walk data (including the offline outbox:
    // queued walks hold routes/reflections and must not be re-uploaded under
    // a new identity), then return to registration.
    await useWalkStore.getState().purgeAllData();
    await clearDeviceId();
    await clearRegistrationStatus();
    queryClient.clear();
    resumeWalkUploads(); // fresh identity, empty outbox
    setDeleteConfirmOpen(false);
    router.replace('/register');
  };

  const handleDeleteAccount = async () => {
    if (isDeleting) return;
    setIsDeleting(true);
    setDeleteError(null);
    try {
      // Stop outbox uploads and wait for any in-flight upload to finish
      // BEFORE deleting server-side, so a queued walk can't be re-created.
      await suspendWalkUploads();
      try {
        await deleteCurrentUser();
        await finishDeletion();
        return;
      } catch {
        // The request failed or timed out, but the server may have deleted
        // the account anyway. Ask before letting uploads run again.
      }
      const check = await checkAccountDeleted(() => getCurrentUser());
      if (check === 'deleted') {
        await finishDeletion();
      } else if (check === 'exists') {
        resumeWalkUploads();
        setDeleteError("We couldn't delete your account. Please check your connection and try again.");
      } else {
        // Can't tell. Keep uploads stopped so nothing is sent to an account
        // that may be gone; trying again (or reopening the app) clears this.
        setDeleteError(
          "We couldn't reach the server to confirm your account was deleted. Please check your connection and try again.",
        );
      }
    } catch {
      setDeleteError("We couldn't finish deleting this device's data. Please try again.");
    } finally {
      setIsDeleting(false);
    }
  };

  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editZip, setEditZip] = useState('');
  const [editBirthDate, setEditBirthDate] = useState('');
  // Profiles that haven't passed the minimum-age check (people who skipped
  // registration, or saved a profile before the check existed) are asked for
  // a birth date before they can add contact details.
  const needsAgeCheck = !user?.ageConfirmed;
  const [ageBlocked, setAgeBlocked] = useState(false);

  const blockForAge = () => {
    void markAgeGateBlocked();
    setAgeBlocked(true);
    setProfileError(null);
    setProfileErrorField(null);
  };

  const openProfileEditor = () => {
    setProfileError(null);
    setProfileErrorField(null);
    setEditName(user?.name || '');
    setEditEmail(user?.email || '');
    setEditPhone(user?.phoneNumber || '');
    setEditZip(user?.zipCode || '');
    setEditBirthDate('');
    setAgeBlocked(false);
    if (needsAgeCheck) isAgeGateBlocked().then(setAgeBlocked);
    setEditProfileOpen(true);
  };

  const handleSaveProfile = () => {
    const email = editEmail.trim();
    const phoneDigits = editPhone.replace(/\D/g, '');
    const zip = editZip.trim();
    if (email && !EMAIL_RE.test(email)) {
      setProfileError('That email doesn\u2019t look right.');
      setProfileErrorField('email');
      return;
    }
    const phoneProblem = phoneDigits ? phoneError(editPhone) : null;
    if (phoneProblem) {
      setProfileError(phoneProblem);
      setProfileErrorField('phone');
      return;
    }
    if (zip && !isValidPostalCode(zip)) {
      setProfileError('That ZIP or postal code doesn\u2019t look right.');
      setProfileErrorField('zip');
      return;
    }
    let birthDate: string | undefined;
    const addsContactInfo = Boolean(editName.trim() || email || phoneDigits || zip);
    if (needsAgeCheck && addsContactInfo) {
      const birth = checkBirthDateInput(editBirthDate);
      if (!birth.ok && birth.reason === 'underage') {
        blockForAge();
        return;
      }
      if (!birth.ok) {
        setProfileError(BIRTH_DATE_ERRORS[birth.reason]);
        setProfileErrorField('birthDate');
        return;
      }
      birthDate = birth.iso;
    }
    setProfileError(null);
    setProfileErrorField(null);
    updateProfile.mutate({
      data: {
        name: editName.trim(),
        email,
        phoneNumber: phoneDigits ? formatPhone(editPhone).trim() : '',
        zipCode: zip,
        ...(birthDate ? { birthDate } : {}),
      }
    }, {
      onSuccess: (updatedUser) => {
        queryClient.setQueryData(getGetCurrentUserQueryKey(), updatedUser);
        setEditProfileOpen(false);
      },
      onError: (err) => {
        if (isUnderageError(err)) {
          blockForAge();
          return;
        }
        setProfileError("We couldn't save your changes. Your edits are still here, so please try again.");
      },
    });
  };

  const openCampusPicker = () => {
    setCampusError(null);
    setCampusPickerOpen(true);
  };

  const handleSaveCampus = (id: string) => {
    setCampusError(null);
    updateProfile.mutate({
      data: { campusId: id }
    }, {
      onSuccess: (updatedUser) => {
        queryClient.setQueryData(getGetCurrentUserQueryKey(), updatedUser);
        setCampusPickerOpen(false);
      },
      onError: () => {
        setCampusError("We couldn't change your campus. Check your connection and try again.");
      },
    });
  };

  const currentCampus = campuses?.find((c) => c.id === user?.campusId);

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={[styles.topBar, { paddingTop: insets.top + 16 }]}>
        <Text variant="h1">Profile</Text>
      </View>

      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 120 }]}>
        <View style={styles.profileHeader}>
          <View>
            <Text variant="h2">{user?.name || 'Anonymous Walker'}</Text>
            <Text variant="bodySm" color="muted">
              {currentCampus?.name || 'No campus selected'}
            </Text>
          </View>
          <Button variant="secondary" size="icon" onPress={openProfileEditor} accessibilityLabel="Edit profile">
            <Feather name="edit-2" size={18} color={colors.foreground} />
          </Button>
        </View>

        <Text variant="h3" style={styles.sectionTitle}>All-Time Impact</Text>
        <View style={styles.statsGrid}>
          <StatCard value={stats?.totalWalks ?? '-'} label="Walks" />
          <StatCard value={stats?.totalMiles != null ? milesToDisplay(stats.totalMiles).toFixed(1) : '-'} label={distanceUnitLabel()} />
          <StatCard value={stats?.totalMinutes ?? '-'} label="Minutes" />
          <StatCard value={stats?.totalCells ?? '-'} label="Areas" />
          <StatCard value={stats?.currentStreak ?? '-'} label="Streak" />
        </View>

        <Text variant="h3" style={[styles.sectionTitle, { marginTop: 24 }]}>Settings</Text>
        <Card style={styles.settingsCard}>
          <Button
            variant="ghost"
            style={styles.settingsRow}
            onPress={openCampusPicker}
            accessibilityLabel={`Campus, ${currentCampus?.name || 'None'}`}
            accessibilityHint="Opens the campus list"
          >
            <View style={styles.settingsRowLeft}>
              <Feather name="map-pin" size={20} color={colors.mutedForeground} />
              <Text variant="body" weight="medium">Campus</Text>
            </View>
            <View style={styles.settingsRowRight}>
              <Text variant="bodySm" color="muted">{currentCampus?.name || 'None'}</Text>
              <Feather name="chevron-right" size={20} color={colors.mutedForeground} />
            </View>
          </Button>
          
          <View style={[styles.divider, { backgroundColor: colors.border }]} />

          <Button
            variant="ghost"
            style={styles.settingsRow}
            onPress={() => { setUnblockDone(false); setUnblockOpen(true); }}
            accessibilityLabel="Blocked in Stories"
            accessibilityHint="Lets you unblock everyone you blocked in Stories"
          >
            <View style={styles.settingsRowLeft}>
              <Feather name="slash" size={20} color={colors.mutedForeground} />
              <Text variant="body" weight="medium">Blocked in Stories</Text>
            </View>
            <View style={styles.settingsRowRight}>
              <Feather name="chevron-right" size={20} color={colors.mutedForeground} />
            </View>
          </Button>

          <View style={[styles.divider, { backgroundColor: colors.border }]} />
          
          <Button
            variant="ghost"
            style={styles.settingsRow}
            onPress={() => router.push('/legal')}
            accessibilityLabel="Privacy and legal"
          >
            <View style={styles.settingsRowLeft}>
              <Feather name="shield" size={20} color={colors.mutedForeground} />
              <Text variant="body" weight="medium">Privacy & Legal</Text>
            </View>
            <View style={styles.settingsRowRight}>
              <Feather name="chevron-right" size={20} color={colors.mutedForeground} />
            </View>
          </Button>
        </Card>

        <Card style={[styles.settingsCard, { marginTop: 16 }]}>
          <Button
            variant="ghost"
            style={styles.settingsRow}
            onPress={() => { setDeleteError(null); setDeleteConfirmOpen(true); }}
            accessibilityLabel="Delete account"
            testID="delete-account-button"
          >
            <View style={styles.settingsRowLeft}>
              <Feather name="trash-2" size={20} color={colors.accentText} />
              <Text variant="body" weight="medium" color="accentText">Delete Account</Text>
            </View>
            <View style={styles.settingsRowRight}>
              <Feather name="chevron-right" size={20} color={colors.mutedForeground} />
            </View>
          </Button>
        </Card>
      </ScrollView>

      {/* Unblock everyone in Stories */}
      <Modal visible={unblockOpen} onClose={() => setUnblockOpen(false)}>
        <Text variant="h2" style={{ marginBottom: 12 }}>{unblockDone ? 'Done' : 'Unblock Everyone?'}</Text>
        <Text variant="body" color="muted" style={{ marginBottom: 24 }}>
          {unblockDone
            ? 'Stories from people you blocked will show again.'
            : "If you blocked anyone in Stories, their stories will show again. We don't show who you blocked, to keep everyone anonymous."}
        </Text>
        <View style={{ gap: 12 }}>
          {unblockDone ? null : (
            <Button
              variant="outline"
              label={clearBlocks.isPending ? 'Unblocking...' : 'Unblock Everyone'}
              disabled={clearBlocks.isPending}
              onPress={() => {
                clearBlocks.mutate(undefined, {
                  onSuccess: () => {
                    setUnblockDone(true);
                    void queryClient.invalidateQueries({ queryKey: getListStoriesQueryKey() });
                  },
                });
              }}
            />
          )}
          <Button variant="primary" label={unblockDone ? 'OK' : 'Cancel'} onPress={() => setUnblockOpen(false)} />
        </View>
      </Modal>

      {/* Delete Account Confirm */}
      <Modal visible={deleteConfirmOpen} onClose={() => !isDeleting && setDeleteConfirmOpen(false)}>
        <Text variant="h2" style={{ marginBottom: 12 }}>Delete Account?</Text>
        <Text variant="body" color="muted" style={{ marginBottom: 24 }}>
          This permanently deletes your name, email, phone, ZIP or postal code, and all of your walks, routes, reflections and stories from our servers, and removes your walks from the community map. This can't be undone.
        </Text>
        {deleteError ? (
          <Text variant="bodySm" color="accentText" style={{ marginBottom: 16 }} accessibilityLiveRegion="polite">{deleteError}</Text>
        ) : null}
        <View style={{ gap: 12 }}>
          <Button
            variant="outline"
            label={isDeleting ? 'Deleting...' : 'Delete Everything'}
            onPress={handleDeleteAccount}
            disabled={isDeleting}
            labelStyle={{ color: colors.accentText }}
            style={{ borderColor: colors.accentText }}
            testID="delete-account-confirm"
          />
          <Button
            variant="primary"
            label="Keep My Account"
            onPress={() => setDeleteConfirmOpen(false)}
            disabled={isDeleting}
          />
        </View>
      </Modal>

      {/* Edit Profile Sheet */}
      <Sheet visible={editProfileOpen} onClose={() => !updateProfile.isPending && setEditProfileOpen(false)}>
        <KeyboardAwareScrollViewCompat
          contentContainerStyle={[styles.sheetContent, { paddingBottom: insets.bottom + 24 }]}
          keyboardShouldPersistTaps="handled"
        >
          <Text variant="h2" style={{ marginBottom: 24 }}>Edit Profile</Text>
          {needsAgeCheck && ageBlocked ? (
            <>
              <Text variant="body" style={{ marginBottom: 24 }} testID="profile-underage">
                {UNDERAGE_MESSAGE}
              </Text>
              <Button label="Close" onPress={() => setEditProfileOpen(false)} />
            </>
          ) : (
          <>
          <View style={styles.formGroup}>
            <Text variant="caption" color="muted" style={styles.label} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">Name</Text>
            <TextInput
              style={[styles.input, { backgroundColor: colors.background, color: colors.foreground, borderColor: colors.border }]}
              value={editName}
              onChangeText={setEditName}
              accessibilityLabel="Name"
              placeholder="Anonymous"
              placeholderTextColor={colors.mutedForeground}
            />
          </View>
          {needsAgeCheck ? (
            <View style={styles.formGroup}>
              <Text variant="caption" color="muted" style={styles.label} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">Date of Birth</Text>
              <TextInput
                style={[styles.input, { backgroundColor: colors.background, color: colors.foreground, borderColor: colors.border }]}
                value={editBirthDate}
                onChangeText={(val) => setEditBirthDate(formatBirthDateInput(val))}
                accessibilityLabel="Date of birth, month, day, year"
                accessibilityHint={fieldError('birthDate')}
                placeholder="MM/DD/YYYY"
                placeholderTextColor={colors.mutedForeground}
                keyboardType="number-pad"
                autoComplete="birthdate-full"
                maxLength={10}
                testID="profile-birthdate"
              />
            </View>
          ) : null}
          <View style={styles.formGroup}>
            <Text variant="caption" color="muted" style={styles.label} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">Email</Text>
            <TextInput
              style={[styles.input, { backgroundColor: colors.background, color: colors.foreground, borderColor: colors.border }]}
              value={editEmail}
              onChangeText={setEditEmail}
              accessibilityLabel="Email"
              accessibilityHint={fieldError('email')}
              placeholder="your@email.com"
              placeholderTextColor={colors.mutedForeground}
              keyboardType="email-address"
              autoCapitalize="none"
              autoComplete="email"
              autoCorrect={false}
              testID="profile-email"
            />
          </View>
          <View style={styles.formGroup}>
            <Text variant="caption" color="muted" style={styles.label} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">Phone Number</Text>
            <TextInput
              style={[styles.input, { backgroundColor: colors.background, color: colors.foreground, borderColor: colors.border }]}
              value={editPhone}
              onChangeText={(val) => setEditPhone(formatPhone(val))}
              accessibilityLabel="Phone number"
              accessibilityHint={fieldError('phone')}
              placeholder="(555) 123-4567"
              placeholderTextColor={colors.mutedForeground}
              keyboardType="phone-pad"
            />
          </View>
          <View style={styles.formGroup}>
            <Text variant="caption" color="muted" style={styles.label} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">ZIP or Postal Code</Text>
            <TextInput
              style={[styles.input, { backgroundColor: colors.background, color: colors.foreground, borderColor: colors.border }]}
              value={editZip}
              onChangeText={(val) => setEditZip(normalizePostalCode(val))}
              accessibilityLabel="ZIP or postal code"
              accessibilityHint={fieldError('zip')}
              placeholder="32224"
              placeholderTextColor={colors.mutedForeground}
              keyboardType="default"
              autoCapitalize="characters"
              maxLength={10}
            />
          </View>
          {profileError ? (
            <Text variant="bodySm" color="accentText" style={{ marginBottom: 12 }} accessibilityLiveRegion="polite">
              {profileError}
            </Text>
          ) : null}
          <Button
            label={updateProfile.isPending ? "Saving..." : "Save"}
            onPress={handleSaveProfile}
            disabled={updateProfile.isPending}
            style={{ marginTop: 12 }}
          />
          </>
          )}
        </KeyboardAwareScrollViewCompat>
      </Sheet>

      {/* Campus Picker Sheet */}
      <Sheet visible={campusPickerOpen} onClose={() => !updateProfile.isPending && setCampusPickerOpen(false)}>
        <View style={styles.sheetContent}>
          <Text variant="h2" style={{ marginBottom: 24 }}>Select Campus</Text>
          {campusError ? (
            <Text variant="bodySm" color="accentText" style={{ marginBottom: 12 }} accessibilityLiveRegion="polite" testID="campus-error">
              {campusError}
            </Text>
          ) : null}
          <ScrollView style={{ maxHeight: 400 }}>
            {campuses?.map((c) => (
              <Button
                key={c.id}
                variant="ghost"
                onPress={() => handleSaveCampus(c.id)}
                disabled={updateProfile.isPending}
                accessibilityLabel={c.name}
                accessibilityState={{ selected: c.id === user?.campusId }}
                style={styles.campusRow}
              >
                <Text variant="body" weight="medium">{c.name}</Text>
                {c.id === user?.campusId && (
                  <Feather name="check" size={20} color={colors.accent} />
                )}
              </Button>
            ))}
          </ScrollView>
        </View>
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  topBar: {
    paddingHorizontal: 24,
    paddingTop: 16,
    paddingBottom: 16,
  },
  content: {
    padding: 24,
    paddingBottom: 120,
  },
  profileHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 40,
  },
  sectionTitle: {
    marginBottom: 16,
  },
  statsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  statCard: {
    width: '48%',
    gap: 8,
  },
  settingsCard: {
    padding: 0,
  },
  settingsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 16,
    paddingHorizontal: 20,
  },
  settingsRowLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  settingsRowRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  divider: {
    height: 1,
    marginLeft: 52,
  },
  sheetContent: {
    padding: 24,
  },
  formGroup: {
    marginBottom: 16,
  },
  label: {
    marginBottom: 8,
  },
  input: {
    height: 52,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 16,
    fontSize: 16,
    fontFamily: 'Inter_400Regular',
  },
  campusRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#414042',
  },
});
