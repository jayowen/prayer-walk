import React, { useEffect, useState } from 'react';
import {
  AccessibilityInfo,
  View,
  StyleSheet,
  TextInput,
  TextInputProps,
  Pressable,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import {
  useUpdateCurrentUser,
  getGetCurrentUserQueryKey,
} from '@workspace/api-client-react';
import { Feather } from '@expo/vector-icons';
import { useColors } from '@/hooks/useColors';
import { Text } from '@/components/Text';
import { Button } from '@/components/Button';
import { markRegistrationDone } from '@/lib/registration';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { KeyboardAwareScrollViewCompat } from '@/components/KeyboardAwareScrollViewCompat';
import { churchConfig } from '@workspace/church-config';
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

type FieldKey = 'name' | 'birthDate' | 'email' | 'phone' | 'zip';
type FormErrors = Partial<Record<FieldKey | 'form', string>>;

interface FieldProps extends TextInputProps {
  /** Visible label (shown in caps). */
  label: string;
  /** What VoiceOver reads for the input. */
  a11yLabel: string;
  error?: string;
}

/**
 * Label, input and error message. The error is attached to the input as its
 * accessibility hint, so VoiceOver reads "Email address, text field, That
 * email doesn't look right" when the field is focused.
 */
function Field({ label, a11yLabel, error, ...inputProps }: FieldProps) {
  const colors = useColors();
  return (
    <View style={styles.field}>
      <Text
        variant="caption"
        color="muted"
        style={styles.label}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {label}
      </Text>
      <TextInput
        {...inputProps}
        accessibilityLabel={a11yLabel}
        accessibilityHint={error}
        style={[
          styles.input,
          {
            backgroundColor: colors.card,
            color: colors.foreground,
            borderRadius: colors.radius.button,
            borderWidth: 1,
            borderColor: error ? colors.accentText : 'transparent',
          },
        ]}
        placeholderTextColor={colors.mutedForeground}
      />
      {error ? (
        <Text
          variant="caption"
          color="accentText"
          style={{ marginTop: 6 }}
          accessibilityLiveRegion="polite"
        >
          {error}
        </Text>
      ) : null}
    </View>
  );
}

export default function RegisterScreen() {
  const colors = useColors();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const updateProfile = useUpdateCurrentUser();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [zip, setZip] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [errors, setErrors] = useState<FormErrors>({});
  // Under the minimum age: the form is replaced by a notice. Remembered on
  // the device, so the form doesn't come back on the next launch.
  const [underage, setUnderage] = useState(false);

  useEffect(() => {
    let cancelled = false;
    isAgeGateBlocked().then((blocked) => {
      if (!cancelled && blocked) setUnderage(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const blockForAge = () => {
    void markAgeGateBlocked();
    setUnderage(true);
    AccessibilityInfo.announceForAccessibility(UNDERAGE_MESSAGE);
  };

  const clearError = (key: FieldKey) => {
    if (errors[key] || errors.form) setErrors((e) => ({ ...e, [key]: undefined, form: undefined }));
  };

  const goToOnboarding = () => router.replace('/onboarding');

  const handleSkip = async () => {
    await markRegistrationDone('skipped');
    goToOnboarding();
  };

  const handleSubmit = () => {
    const next: typeof errors = {};
    const trimmedName = name.trim();
    const trimmedEmail = email.trim();
    const phoneDigits = phone.replace(/\D/g, '');
    const trimmedZip = zip.trim();

    if (!trimmedName) next.name = 'Please enter your name.';

    const birth = checkBirthDateInput(birthDate);
    if (!birth.ok && birth.reason === 'underage') {
      blockForAge();
      return;
    }
    if (!birth.ok) next.birthDate = BIRTH_DATE_ERRORS[birth.reason];

    if (!trimmedEmail) next.email = 'Please enter your email address.';
    else if (!EMAIL_RE.test(trimmedEmail)) next.email = 'That email doesn\u2019t look right.';

    if (!phoneDigits) next.phone = 'Please enter your phone number.';
    else {
      const pe = phoneError(phone);
      if (pe) next.phone = pe;
    }

    if (!trimmedZip) next.zip = 'Please enter your ZIP or postal code.';
    else if (!isValidPostalCode(trimmedZip)) next.zip = 'That ZIP or postal code doesn\u2019t look right.';

    setErrors(next);
    const firstError = next.name ?? next.birthDate ?? next.email ?? next.phone ?? next.zip;
    if (firstError || !birth.ok) {
      if (firstError) AccessibilityInfo.announceForAccessibility(firstError);
      return;
    }

    updateProfile.mutate(
      {
        data: {
          name: trimmedName,
          email: trimmedEmail,
          phoneNumber: formatPhone(phone).trim(),
          zipCode: trimmedZip,
          birthDate: birth.iso,
        },
      },
      {
        onSuccess: async (updatedUser) => {
          queryClient.setQueryData(getGetCurrentUserQueryKey(), updatedUser);
          await markRegistrationDone('registered');
          goToOnboarding();
        },
        onError: (err) => {
          if (isUnderageError(err)) {
            blockForAge();
            return;
          }
          const message = 'Something went wrong saving your info. Please try again.';
          setErrors({ form: message });
          AccessibilityInfo.announceForAccessibility(message);
        },
      }
    );
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <KeyboardAwareScrollViewCompat
        contentContainerStyle={[
          styles.content,
          { paddingTop: insets.top + 32, paddingBottom: insets.bottom + 32 },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.header}>
          <View style={[styles.logo, { backgroundColor: colors.accent, borderRadius: 20 }]}>
            <Feather name="map-pin" size={34} color={colors.primaryForeground} />
          </View>
          <Text style={styles.brand} adjustsFontSizeToFit numberOfLines={2}>
            {churchConfig.church.name.toUpperCase()}
          </Text>
          <Text variant="h3" color="muted" weight="regular" style={styles.brandSub}>
            {churchConfig.app.name}
          </Text>
          <Text variant="body" style={styles.tagline}>
            Cover your city in prayer, together.
          </Text>
        </View>

        {underage ? (
          <View testID="register-underage">
            <Text variant="body" style={{ textAlign: 'center', marginBottom: 24 }}>
              {UNDERAGE_MESSAGE}
            </Text>
            <Button label="Continue" size="lg" onPress={handleSkip} testID="register-underage-continue" />
          </View>
        ) : (
        <>
        <Field
          label="NAME"
          a11yLabel="Name"
          error={errors.name}
          placeholder="Your name"
          value={name}
          onChangeText={(t) => {
            setName(t);
            clearError('name');
          }}
          autoCapitalize="words"
          autoComplete="name"
          testID="register-name"
        />

        <Field
          label="DATE OF BIRTH"
          a11yLabel="Date of birth, month, day, year"
          error={errors.birthDate}
          placeholder="MM/DD/YYYY"
          value={birthDate}
          onChangeText={(t) => {
            setBirthDate(formatBirthDateInput(t));
            clearError('birthDate');
          }}
          keyboardType="number-pad"
          autoComplete="birthdate-full"
          maxLength={10}
          testID="register-birthdate"
        />

        <Field
          label="EMAIL ADDRESS"
          a11yLabel="Email address"
          error={errors.email}
          placeholder="your@email.com"
          value={email}
          onChangeText={(t) => {
            setEmail(t);
            clearError('email');
          }}
          keyboardType="email-address"
          autoCapitalize="none"
          autoComplete="email"
          autoCorrect={false}
          testID="register-email"
        />

        <Field
          label="PHONE NUMBER"
          a11yLabel="Phone number"
          error={errors.phone}
          placeholder="(555) 555-5555 or +44 20 ..."
          value={phone}
          onChangeText={(t) => {
            setPhone(formatPhone(t));
            clearError('phone');
          }}
          keyboardType="phone-pad"
          autoComplete="tel"
          testID="register-phone"
        />

        <Field
          label="ZIP OR POSTAL CODE"
          a11yLabel="ZIP or postal code"
          error={errors.zip}
          placeholder="32202"
          value={zip}
          onChangeText={(t) => {
            setZip(normalizePostalCode(t));
            clearError('zip');
          }}
          keyboardType="default"
          autoCapitalize="characters"
          autoComplete="postal-code"
          testID="register-zip"
        />

        {errors.form ? (
          <Text
            variant="bodySm"
            color="accentText"
            style={{ textAlign: 'center', marginBottom: 12 }}
            accessibilityLiveRegion="polite"
            testID="register-form-error"
          >
            {errors.form}
          </Text>
        ) : null}

        <Button
          label={updateProfile.isPending ? 'Saving...' : 'Get Started'}
          size="lg"
          disabled={updateProfile.isPending}
          onPress={handleSubmit}
          style={styles.submit}
          testID="register-submit"
        />

        <Pressable
          onPress={handleSkip}
          accessibilityRole="button"
          accessibilityLabel="Continue without signing in"
          testID="register-skip"
          style={({ pressed }) => [styles.skip, pressed && { opacity: 0.6 }]}
        >
          <Text variant="bodySm" color="muted">
            Continue without signing in
          </Text>
        </Pressable>
        </>
        )}

        {/* App Store guideline 5.1.1(i): the privacy policy must be reachable
            from the screen where personal data is first collected. */}
        <View style={styles.legalNote}>
          <Text variant="caption" color="muted" style={{ textAlign: 'center' }}>
            We use this to follow up with prayer-walk participants. We never sell
            your data.
          </Text>
          <Pressable
            onPress={() => router.push('/legal')}
            accessibilityRole="link"
            accessibilityLabel="Read the privacy policy"
            testID="register-privacy-link"
            style={({ pressed }) => [styles.legalLink, pressed && { opacity: 0.6 }]}
          >
            <Text
              variant="caption"
              weight="semibold"
              color="accentText"
              style={{ textAlign: 'center' }}
            >
              Read our Privacy Policy
            </Text>
          </Pressable>
        </View>
      </KeyboardAwareScrollViewCompat>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    padding: 24,
    paddingTop: 32,
    paddingBottom: 32,
  },
  header: {
    alignItems: 'center',
    marginBottom: 40,
  },
  logo: {
    width: 72,
    height: 72,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 28,
  },
  brand: {
    fontSize: 32,
    lineHeight: 40,
    textAlign: 'center',
    fontFamily: 'Inter_700Bold',
    letterSpacing: 2,
  },
  brandSub: {
    marginTop: 4,
  },
  tagline: {
    marginTop: 28,
    textAlign: 'center',
  },
  field: {
    marginBottom: 20,
  },
  label: {
    letterSpacing: 1,
    marginBottom: 8,
  },
  input: {
    paddingVertical: 16,
    paddingHorizontal: 16,
    fontSize: 16,
    fontFamily: 'Inter_400Regular',
  },
  submit: {
    marginTop: 8,
  },
  skip: {
    alignItems: 'center',
    marginTop: 24,
    padding: 8,
  },
  legalNote: {
    marginTop: 24,
    paddingHorizontal: 8,
    gap: 6,
  },
  legalLink: {
    paddingVertical: 6,
  },
});
