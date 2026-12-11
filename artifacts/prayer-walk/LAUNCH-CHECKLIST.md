# Prayer Walk (Expo app): launch checklist template

This checklist is for the **Android** release. The iPhone app on the App Store is
the native Swift app (`artifacts/prayer-walk-ios`, see its own LAUNCH-CHECKLIST.md).
The Expo app can also build for iOS, and the iOS steps below are kept for teams
that choose to ship it instead; skip them if you ship the Swift app.

Work top to bottom. Copy this file into your own tracker if you want owners and
dates per step.

- Everything you paste into App Store Connect: [APP_STORE_LISTING.md](./APP_STORE_LISTING.md)
- Everything you paste into Google Play Console: [GOOGLE_PLAY_LISTING.md](./GOOGLE_PLAY_LISTING.md)
- Repo setup, server hosting and settings: [docs/SETUP.md](../../docs/SETUP.md)

Apple review usually takes 1 to 3 days. Leave a week before any date you are
announcing.

## 1. Settings and server

- [ ] Fill in `lib/church-config/church.json`: church name, website and emails;
      app name, URL scheme, iOS bundle id, Android package, Expo slug; your
      API domain; brand colors; map reference latitude and default center;
      campuses; Scripture translation and notice. Then run
      `pnpm run church:apply` from the repo root.
- [ ] Edit `content/` (prompts, passages, passage text, guide) if you want your
      own wording, and run `pnpm run church:apply` again.
- [ ] Replace the placeholder icon in `artifacts/prayer-walk/assets/images/`
      (`icon.png` 1024 x 1024 opaque RGB, `adaptive-icon.png` 1024 x 1024 with
      the mark inside the middle 66%, `favicon.png` 256 x 256).
- [ ] Set `privacy.effectiveDate` (and `privacy.hostingProvider` if you don't
      host on Railway) in `lib/church-config/church.json`. Both apps and the
      web privacy page show them. The release preflight refuses a production
      build while the date is empty.
- [ ] Deploy the API server and database, then run the smoke test against it:

```bash
DOMAIN=[API DOMAIN] bash artifacts/api-server/scripts/smoke-test.sh
```

- [ ] Open `https://[API DOMAIN]/privacy/` and `/privacy/support/` and read
      the rendered pages.

## 2. Accounts, contacts and legal

- [ ] Someone reads `church.privacyEmail`. Send it a test email.
- [ ] The app is on the church's Apple Developer **organization** account, and
      you know the exact legal entity name for the copyright line.
- [ ] Decide whether the church will use contact details for follow-up. The
      privacy labels and the privacy manifest in `app.json` declare Name, Email
      and Phone for "Developer's Advertising or Marketing". If not, remove that
      purpose from both before the build.
- [ ] Pick the App Review contact: first name, last name, phone with country
      code, and an email someone reads.
- [ ] Create the App Store Connect record: platform iOS, your app name, bundle
      ID from church.json `app.iosBundleId`, any unused SKU.
- [ ] Create the Google Play app with the package from church.json
      `app.androidPackage`.
- [ ] Staff who will approve stories know the review page
      (`https://[API DOMAIN]/review/stories`) and its password
      (`STORY_REVIEW_PASSWORD` on the server).

## 3. Build

Builds run on Expo's build service (EAS). EAS sets build numbers itself
(`appVersionSource: remote`, `autoIncrement` on production), so nothing is
bumped by hand. Do not add `ios.buildNumber` or `android.versionCode` to
`app.json`.

- [ ] Link the Expo project once:

```bash
cd artifacts/prayer-walk && npx eas-cli init
```

`app.config.js` is dynamic, so `eas init` prints the new project id instead of
writing it. Put the id in church.json `app.easProjectId` and your Expo account
or organization name in `app.expoOwner`.

- [ ] Store the Android Maps key as an EAS environment variable named
      `GOOGLE_MAPS_ANDROID_API_KEY` (see
      [GOOGLE_PLAY_LISTING.md](./GOOGLE_PLAY_LISTING.md)).
- [ ] Connect the church's Apple account (you type the Apple ID password and
      the code Apple sends):

```bash
cd artifacts/prayer-walk && npx eas-cli credentials --platform ios
```

- [ ] Check the release settings locally. This is the same check EAS runs
      before every build (`eas-build-pre-install`):

```bash
cd artifacts/prayer-walk && EAS_BUILD_PROFILE=production node scripts/preflight.js
```

It fails on: a placeholder API domain (`*.example.org`) or template bundle id
(`org.example.*`); dev hosts (localhost, loopback, LAN, `.local`, ngrok, Expo
tunnels) or plain http; a missing or vague location permission sentence;
background modes other than `location`; any Always-location, camera,
microphone, photo or Face ID key in the resolved Info.plist; a missing
`ITSAppUsesNonExemptEncryption: false`; and the unset privacy effective date.

- [ ] Build and upload:

```bash
cd artifacts/prayer-walk && npx eas-cli build --platform ios --profile production --auto-submit
cd artifacts/prayer-walk && npx eas-cli build --platform android --profile production
```

- [ ] In App Store Connect > TestFlight, wait for processing and add testers.
      For Android, `eas submit -p android` sends the build to the internal
      testing track as a draft.

## 4. Test on real phones

The simulator and Expo Go cannot test a moving walk with the screen locked.
Use a TestFlight build and an internal-track Android build.

- [ ] Fresh install: tap "Continue without signing in" and pick a campus. Pick
      a campus without map coordinates (for example "Online") once too.
- [ ] Location denied: tap Begin Walk and choose Don't Allow. The app explains
      and does not start a walk. Turn location on in Settings, return, and
      start a walk.
- [ ] Android: with "Approximate" location only, the app refuses to start a
      walk and explains how to allow Precise.
- [ ] Recenter with location denied shows an explanation.
- [ ] Walk outside for 20 minutes or more with the phone locked in your pocket
      for most of it. iPhone shows the blue location indicator; Android shows
      the walk notification. Unlock at the end: the route covers the whole walk.
- [ ] Pause the walk, lock the phone, walk a block, unlock and resume. The
      paused stretch is not recorded.
- [ ] Force-quit the app in the middle of a walk, reopen it, and confirm the
      walk resumes with its time and route.
- [ ] Open prayer prompts during the walk. If you added recordings, try
      read-aloud and confirm it stops when you switch tabs; if you did not, no
      speaker button shows.
- [ ] End the walk, type a reflection (the keyboard should not cover the box),
      and save. The walk shows on the map, in My Walks and in your stats.
- [ ] Offline save: turn on airplane mode near the end of a walk, end and save
      it, turn airplane mode off, and confirm the walk uploads without
      restarting the app.
- [ ] Passages in airplane mode: open several passages. Each shows full text
      and your translation's notice.
- [ ] Maps: hexes and route lines draw on both platforms. A blank Android map
      means the Google Maps key is missing or restricted to the wrong
      certificate.
- [ ] Pan the map to where staff have walked and confirm community hexes show.
- [ ] Share a story, approve it on the review page, and see it in the Stories
      tab. Report it from another phone and confirm it leaves the feed.
- [ ] Profile > Privacy & Legal shows your church name, contact email,
      effective date and Scripture notice.
- [ ] Profile > Delete Account. The app returns to the registration screen. Do
      this last.

If anything fails, fix it and rebuild. EAS raises the build number for you.

## 5. Screenshots

Have staff record a few real walks first so the community map has coverage.
A map with no hexes, or a different city, fails guideline 2.3.1 (screenshots
must show the app accurately).

`scripts/capture-screenshots.sh` boots the "iPhone 17 Pro Max" simulator
(captures at 1320 x 2868, the 6.9-inch size), sets the status bar to 9:41 with
full signal and battery, sets the simulator location to `map.defaultCenter`
from church.json, starts the app, and saves one PNG each time you press Enter
into `screenshots/6.9-inch/`. It needs a Mac with Xcode command line tools.
`DEVICE_NAME`, `SIM_LAT` and `SIM_LNG` override the defaults.

- [ ] Run it from the app folder:

```bash
cd artifacts/prayer-walk
EXPO_PUBLIC_DOMAIN=[API DOMAIN] ./scripts/capture-screenshots.sh
```

- [ ] For the active-walk shot, give the simulator a route in your city. The
      built-in City Run and Freeway Drive routes are in California. Example
      (swap in points near your default center, and `booted` for a device id
      if more than one simulator runs):

```bash
xcrun simctl location booted start --speed=1.4 [LAT1],[LNG1] [LAT2],[LNG2] [LAT3],[LNG3]
```

- [ ] Look at every image at full size. Status bar text is light on dark. No
      permission sheets, spinners, keyboards, dev menus or personal details.
- [ ] Run the size and transparency check (the folder argument is required):

```bash
node scripts/validate-store-screenshots.cjs screenshots/6.9-inch
```

- [ ] Android: take at least two phone screenshots from the Android build.

## 6. Fill in the stores

- [ ] Work down [APP_STORE_LISTING.md](./APP_STORE_LISTING.md): name, subtitle,
      categories, copyright, URLs, promotional text, description, keywords,
      screenshots, review contact and notes, age rating, export compliance,
      content rights and App Privacy labels.
- [ ] Work down [GOOGLE_PLAY_LISTING.md](./GOOGLE_PLAY_LISTING.md): store
      listing, content rating, data safety, target audience, foreground
      service declaration and video.
- [ ] Keep these consistent: the App Store privacy labels, the Play data
      safety form, the privacy manifest in `app.json`, the in-app policy
      (`app/legal.tsx`) and the web policy (`artifacts/privacy-policy`).

## 7. Submit

- [ ] Select the build you tested in step 4.
- [ ] Version Release: "Manually release this version".
- [ ] Add for Review, then Submit. Watch App Store Connect and Play Console
      for questions.
- [ ] Promote the tested Android build from internal testing to Production.
- [ ] After approval, release when the church is ready.
