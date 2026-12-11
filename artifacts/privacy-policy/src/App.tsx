import { Route, Switch, Router as WouterRouter } from 'wouter';
import { Shield } from 'lucide-react';
import React from 'react';
import { churchConfig } from '@workspace/church-config';
import { HOST_MINIMUM_AGE, MINIMUM_PROFILE_AGE } from '@workspace/profile-policy';

// Church name, emails, website and Scripture notice come from
// lib/church-config/church.json. The two ages come from
// lib/profile-policy, the same values the app and server enforce.
//
// The effective date and hosting line come from church.json `privacy`, the
// same values both apps show. Before you publish, have someone at your church
// read the whole policy against how you will use the data.
const EFFECTIVE_DATE = churchConfig.privacy.effectiveDate || 'not yet set';
const HOSTING_PROVIDER = churchConfig.privacy.hostingProvider;

const CHURCH_NAME = churchConfig.church.name;
const APP_NAME = churchConfig.app.name;
const PRIVACY_EMAIL = churchConfig.church.privacyEmail;
const SUPPORT_EMAIL = churchConfig.church.supportEmail;
const WEBSITE = churchConfig.church.website;
const SCRIPTURE = churchConfig.scripture;

/** "https://www.example.org/" -> "example.org", for link text. */
function displayHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

const linkClass =
  'text-primary hover:text-accent font-medium underline underline-offset-4 decoration-primary/30 hover:decoration-primary transition-all';

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mb-14 animate-in fade-in slide-in-from-bottom-4 duration-700 ease-out fill-mode-both" style={{ animationTimeline: 'view()', animationRange: 'entry 10% cover 25%' }}>
      <h2 className="text-2xl font-semibold mb-5 text-foreground tracking-tight">{title}</h2>
      <div className="space-y-5 text-muted-foreground leading-relaxed text-[17px]">
        {children}
      </div>
    </section>
  );
}

function Home() {
  return (
    <div className="min-h-[100dvh] bg-background text-foreground font-sans selection:bg-primary/40 selection:text-white pb-20">
      <header className="border-b border-border bg-card/80 backdrop-blur-md sticky top-0 z-20">
        <div className="max-w-3xl mx-auto px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-full bg-primary/20 flex items-center justify-center text-primary">
              <Shield className="w-4 h-4" />
            </div>
            <span className="font-semibold tracking-wide text-foreground">{APP_NAME}</span>
          </div>
          <a href="/privacy/support/" className="text-sm font-medium text-muted-foreground hover:text-foreground transition-colors">
            App support
          </a>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-6 py-16 md:py-24">
        <div className="mb-20 animate-in fade-in slide-in-from-bottom-4 duration-700 ease-out">
          <h1 className="text-4xl md:text-5xl font-bold tracking-tight mb-6 text-foreground">Privacy Policy</h1>
          <p className="text-lg text-muted-foreground">
            The {APP_NAME} app from {CHURCH_NAME}
            <br />
            Effective {EFFECTIVE_DATE}
          </p>
        </div>

        <div className="max-w-none">
          <Section title="What We Collect">
            <p>Signing up is optional. You can tap “Continue without signing in” and use the app without giving us any contact details. If you do sign up, the form asks for your name, email address, phone number, and ZIP or postal code, and all four are required to finish. It also asks for your date of birth, because you must be {MINIMUM_PROFILE_AGE} or older to create a profile. We keep your date of birth so we can check whether you are {HOST_MINIMUM_AGE} or older, the minimum age to host a group walk. It is never shown to anyone else. Anyone under {MINIMUM_PROFILE_AGE} can still record walks without signing up, but cannot add a name or contact details. You can add, change, or clear them later in Profile.</p>
            <p>When you first open the app, you choose your home campus. Your choice is saved to our servers, whether or not you sign up, so your walks count toward that campus.</p>
            <p>When you record a prayer walk, we collect your GPS route, the neighborhood areas (hex cells) you covered, distance, duration, group size, and any private reflection you write.</p>
            <p>The first time it opens, the app creates a random device identifier. It is sent with every request to our servers. When you choose a campus or save a walk, a user record is created for you there, even if you never sign up. That record holds no name or contact details unless you add them. The identifier is not your name or a password. We do not collect advertising identifiers, and we do not track you across other apps or websites.</p>
          </Section>

          <Section title="How We Use It">
            <p>Contact info helps {CHURCH_NAME} follow up with prayer-walk participants and understand which communities are engaged. Walk data powers your personal stats and the community coverage map.</p>
            <p>We never sell your data, and we never share it with third parties for marketing or advertising. The app's servers and database are hosted by {HOSTING_PROVIDER}, and maps are provided by Apple Maps on iPhone and Google Maps on Android.</p>
          </Section>

          <Section title="Location Data">
            <p>Your route is recorded only while a walk is active, from the moment you tap Begin Walk until you pause or end it. Recording continues if you lock your phone during a walk, and your phone shows a location indicator (iPhone) or a notification (Android) while it does. The app never uses your location when no walk is running. When you save a walk, the route and the areas you covered are uploaded to our servers.</p>
            <p>Your individual route is never shown to other users. The community map shows only anonymous, combined coverage: the hex cells the community has walked.</p>
            <p>The public walk feed shows each walk’s distance, length rounded to 5 minutes, group size, and campus, with only the date of the walk, not the time of day. It never shows your name or your route.</p>
          </Section>

          <Section title="Reflections">
            <p>Reflections you write at the end of a walk are completely private and never appear on the community feed.</p>
          </Section>

          <Section title="Stories">
            <p>If you share a story, we store its text, your campus, whether you chose to show your first name, and when you shared it. Church staff read every story before it appears in the app's Stories tab. Other walkers see only the story, your first name or &ldquo;A walker&rdquo;, your campus, and the month. Never your route, neighborhood, contact details, or the date and time of your walk.</p>
            <p>If you report a story or block someone, we store that with your device identifier so the story stays hidden for you. The person you block is never told. You can delete any of your stories at any time from Stories &rarr; Mine.</p>
          </Section>

          <Section title="Offline Mode">
            <p>If you end a walk while offline, the app keeps it on your device and uploads it once you are back online. A walk is uploaded only after you save it. Your device identifier and campus choice are sent to our servers as you use the app, as described above.</p>
          </Section>

          <Section title="Retention & Deletion">
            <p>We keep your data for as long as your account exists. You can delete your account at any time from Profile &rarr; Delete Account. This permanently removes your profile, contact info, walks, routes, reflections, and stories from our servers.</p>
            <p>When you delete your account, your walks are also removed from the combined community map: each map area you walked loses your walks from its count, and areas only you walked disappear.</p>
            <p>You can also request deletion or a copy of your data by contacting us at the email below.</p>
          </Section>

          <Section title="Scripture">
            <p>
              {SCRIPTURE.notice}
              {SCRIPTURE.url ? (
                <>
                  {' '}Learn more at{' '}
                  <a href={SCRIPTURE.url} target="_blank" rel="noopener noreferrer" className={linkClass}>{displayHost(SCRIPTURE.url)}</a>.
                </>
              ) : null}
            </p>
          </Section>

          <Section title="Contact Us">
            <p>Questions about privacy or your data? Reach out to {CHURCH_NAME} at <a href={`mailto:${PRIVACY_EMAIL}`} className={linkClass}>{PRIVACY_EMAIL}</a>, or through <a href={WEBSITE} target="_blank" rel="noopener noreferrer" className={linkClass}>{displayHost(WEBSITE)}</a>.</p>
          </Section>
        </div>
      </main>

      <footer className="max-w-3xl mx-auto px-6 border-t border-border pt-12 mt-8">
        <div className="flex flex-col md:flex-row items-center justify-between gap-4">
          <p className="text-muted-foreground text-sm">
            &copy; {new Date().getFullYear()} {CHURCH_NAME}.
          </p>
          <a href={WEBSITE} target="_blank" rel="noopener noreferrer" className="text-sm font-medium text-muted-foreground hover:text-foreground transition-colors">
            {displayHost(WEBSITE)}
          </a>
        </div>
      </footer>
    </div>
  );
}

function NotFound() {
  return (
    <div className="min-h-[100dvh] flex flex-col items-center justify-center bg-background text-foreground text-center px-6">
      <h2 className="text-3xl font-bold mb-4">Page not found</h2>
      <p className="text-muted-foreground mb-8">The page you're looking for doesn't exist.</p>
      <a href="/privacy/" className="text-primary hover:text-accent font-medium underline underline-offset-4">Privacy policy</a>
    </div>
  );
}

function Support() {
  return (
    <div className="min-h-[100dvh] bg-background text-foreground px-6 py-16">
      <main className="max-w-3xl mx-auto">
        <a href="/privacy/" className="text-primary underline underline-offset-4">Privacy policy</a>
        <h1 className="text-4xl font-bold mt-10 mb-4">{APP_NAME} support</h1>
        <p className="text-muted-foreground mb-10">Help with the {APP_NAME} app from {CHURCH_NAME}</p>
        <Section title="Location and recording">
          <p>To record a walk, allow location access while using the app. Recording continues if you lock your phone during a walk. If access was denied, enable location for {APP_NAME} in your phone's Settings (on Android, choose Precise location), then return to the app.</p>
        </Section>
        <Section title="Saving a walk">
          <p>After ending a walk, tap Save Walk. If you are offline, the walk stays on this device and uploads when connectivity returns. Keep the app installed until it has uploaded.</p>
        </Section>
        <Section title="Accounts and privacy">
          <p>You can walk without registering. To delete your account and walks, open Profile → Delete Account while online and confirm. Read the <a className="text-primary underline" href="/privacy/">privacy policy</a> for more information.</p>
        </Section>
        <Section title="Contact">
          {SUPPORT_EMAIL === PRIVACY_EMAIL ? (
            <p>For app support, privacy questions or data requests, email <a className="text-primary underline" href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>. Please do not email GPS routes or sensitive details.</p>
          ) : (
            <p>For app support, email <a className="text-primary underline" href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>. For privacy questions or data requests, email <a className="text-primary underline" href={`mailto:${PRIVACY_EMAIL}`}>{PRIVACY_EMAIL}</a>. Please do not email GPS routes or sensitive details.</p>
          )}
        </Section>
      </main>
    </div>
  );
}

function Router() {
  return (
    <Switch>
      <Route path="/support/" component={Support} />
      <Route path="/" component={Home} />
      <Route component={NotFound} />
    </Switch>
  );
}

function App() {
  return (
    <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}>
      <Router />
    </WouterRouter>
  );
}

export default App;