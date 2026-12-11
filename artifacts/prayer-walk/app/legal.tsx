import React from 'react';
import { StyleSheet, View, ScrollView, Platform } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColors } from '@/hooks/useColors';
import { Text } from '@/components/Text';
import { Button } from '@/components/Button';
import { Feather } from '@expo/vector-icons';
import { PASSAGE_COPYRIGHT } from '@/lib/passage-text';
import { HOST_MINIMUM_AGE, MINIMUM_PROFILE_AGE } from '@workspace/profile-policy';
import { churchConfig } from '@workspace/church-config';

// The effective date and hosting line come from church.json `privacy`, the
// same values the iPhone app and the web privacy page show. The release
// preflight (scripts/preflight.js) refuses a production build while the date
// is empty.
const EFFECTIVE_DATE = churchConfig.privacy.effectiveDate || 'not yet set';
const CHURCH_NAME = churchConfig.church.name;
const CONTACT_EMAIL = churchConfig.church.privacyEmail;
const CHURCH_WEBSITE = churchConfig.church.website.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');
const HOSTING_NOTE = churchConfig.privacy.hostingProvider;

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      <Text variant="h3" style={styles.sectionTitle}>{title}</Text>
      {children}
    </View>
  );
}

function Body({ children }: { children: React.ReactNode }) {
  return (
    <Text variant="body" color="muted" style={styles.text}>{children}</Text>
  );
}

export default function LegalScreen() {
  const colors = useColors();
  const router = useRouter();
  const insets = useSafeAreaInsets();

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <View style={[styles.header, { borderBottomColor: colors.border }, Platform.OS === 'android' && { paddingTop: insets.top + 12 }]}>
        <Button variant="ghost" size="icon" onPress={() => router.back()} accessibilityLabel="Close">
          <Feather name="x" size={24} color={colors.foreground} />
        </Button>
        <Text variant="h3" style={styles.headerTitle}>Privacy & Legal</Text>
        <View style={{ width: 44 }} />
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <Text variant="h2" style={styles.title}>Privacy Policy</Text>
        <Text variant="bodySm" color="muted" style={{ marginBottom: 32 }}>
          {churchConfig.app.name} app by {CHURCH_NAME}{'\n'}Effective {EFFECTIVE_DATE}
        </Text>

        <Section title="What We Collect">
          <Body>
            Signing up is optional. You can tap “Continue without signing in” and use the app without giving us any contact details. If you do sign up, the form asks for your name, email address, phone number, and ZIP or postal code, and all four are required to finish. It also asks for your date of birth, because you must be {MINIMUM_PROFILE_AGE} or older to create a profile. We keep your date of birth so we can check whether you are {HOST_MINIMUM_AGE} or older, the minimum age to host a group walk. It is never shown to anyone else. Anyone under {MINIMUM_PROFILE_AGE} can still record walks without signing up, but cannot add a name or contact details. You can add, change, or clear them later in Profile.
          </Body>
          <Body>
            When you first open the app, you choose your home campus. Your choice is saved to our servers, whether or not you sign up, so your walks count toward that campus.
          </Body>
          <Body>
            When you record a prayer walk, we collect your GPS route, the neighborhood areas (hex cells) you covered, distance, duration, group size, and any private reflection you write.
          </Body>
          <Body>
            The first time it opens, the app creates a random device identifier. It is sent with every request to our servers. When you choose a campus or save a walk, a user record is created for you there, even if you never sign up. That record holds no name or contact details unless you add them. The identifier is not your name or a password. We do not collect advertising identifiers, and we do not track you across other apps or websites.
          </Body>
        </Section>

        <Section title="How We Use It">
          <Body>
            Contact info helps {CHURCH_NAME} follow up with prayer-walk participants and understand which communities are engaged. Walk data powers your personal stats and the community coverage map.
          </Body>
          <Body>
            We never sell your data, and we never share it with third parties for marketing or advertising. The app's servers and database are hosted by {HOSTING_NOTE}. {Platform.OS === 'android' ? 'On Android, maps are provided by Google Maps, which receives your device’s map requests to draw the map.' : 'Maps are provided by Apple Maps.'}
          </Body>
        </Section>

        <Section title="Location Data">
          <Body>
            Your route is recorded only while a walk is active, from the moment you tap Begin Walk until you pause or end it. Recording continues if you lock your phone during a walk, and your phone shows {Platform.OS === 'android' ? 'a notification' : 'a location indicator'} while it does. The app never uses your location when no walk is running. When you save a walk, the route and the areas you covered are uploaded to our servers.
          </Body>
          <Body>
            Your individual route is never shown to other users. The community map shows only anonymous, combined coverage: the hex cells the community has walked.
          </Body>
          <Body>
            The public walk feed shows each walk’s distance, length rounded to 5 minutes, group size, and campus, with only the date of the walk, not the time of day. It never shows your name or your route.
          </Body>
        </Section>

        <Section title="Reflections">
          <Body>
            Reflections you write at the end of a walk are completely private and never appear on the community feed.
          </Body>
        </Section>

        <Section title="Stories">
          <Body>
            If you share a story, we store its text, your campus, whether you chose to show your first name, and when you shared it. Church staff read every story before it appears in the Stories tab. Other walkers see only the story, your first name or "A walker", your campus, and the month. Never your route, neighborhood, contact details, or the date and time of your walk.
          </Body>
          <Body>
            If you report a story or block someone, we store that with your device identifier so the story stays hidden for you. The person you block is never told. You can delete any of your stories at any time from Stories → Mine.
          </Body>
        </Section>

        <Section title="Offline Mode">
          <Body>
            If you end a walk while offline, the app keeps it on your device and uploads it once you are back online. A walk is uploaded only after you save it. Your device identifier and campus choice are sent to our servers as you use the app, as described above.
          </Body>
        </Section>

        <Section title="Retention & Deletion">
          <Body>
            We keep your data for as long as your account exists. You can delete your account at any time from Profile → Delete Account. This permanently removes your profile, contact info, walks, routes, reflections, and stories from our servers.
          </Body>
          <Body>
            When you delete your account, your walks are also removed from the combined community map: each map area you walked loses your walks from its count, and areas only you walked disappear.
          </Body>
          <Body>
            You can also request deletion or a copy of your data by contacting us at the email below.
          </Body>
        </Section>

        <Section title="Scripture">
          <Body>{PASSAGE_COPYRIGHT}</Body>
          <Body>
            The Bible passages and the verse in the Prayer Walk Guide are from the {churchConfig.scripture.translation}.{churchConfig.scripture.url ? ` Learn more at ${churchConfig.scripture.url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')}.` : ''}
          </Body>
        </Section>

        <Section title="Contact Us">
          <Body>
            Questions about privacy or your data? Reach out to {CHURCH_NAME} at {CONTACT_EMAIL}, or through {CHURCH_WEBSITE}.
          </Body>
        </Section>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: Platform.OS === 'ios' ? 12 : 24, // Modal presentation handles top inset usually
    paddingBottom: 12,
    paddingHorizontal: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerTitle: {
    flex: 1,
    textAlign: 'center',
  },
  content: {
    padding: 24,
    paddingBottom: 60,
  },
  title: {
    marginBottom: 8,
  },
  section: {
    marginBottom: 24,
  },
  sectionTitle: {
    marginBottom: 8,
  },
  text: {
    marginBottom: 12,
    lineHeight: 24,
  },
});
