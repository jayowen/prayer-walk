# iPhone app (Swift): App Store launch checklist

Work top to bottom. Fill in the blanks marked `[...]`.

- What App Review cares about and where it lives in the code:
  [APP_STORE_COMPLIANCE.md](./APP_STORE_COMPLIANCE.md)
- Everything you paste into App Store Connect:
  [../prayer-walk/APP_STORE_LISTING.md](../prayer-walk/APP_STORE_LISTING.md)

You build, sign and upload with Xcode on a Mac. There is no Expo or EAS step
for this app.

| Step                                        | Owner      | Done |
| ------------------------------------------- | ---------- | ---- |
| 1. Church settings and server               | Developer  | [ ]  |
| 2. Church approvals and contacts            | Church     | [ ]  |
| 3. App Store Connect record                 | Developer  | [ ]  |
| 4. Archive and upload to TestFlight         | Developer  | [ ]  |
| 5. Real-iPhone walk test from TestFlight    | Church     | [ ]  |
| 6. Screenshots                              | Developer  | [ ]  |
| 7. App Store Connect listing                | Church     | [ ]  |
| 8. Submit for review                        | Church     | [ ]  |

## 1. Church settings and server

- [ ] Fill in `lib/church-config/church.json`: church name, website, emails,
      `app.name`, `app.scheme`, `app.iosBundleId` (for example
      `org.yourchurch.prayerwalk`), `app.appleTeamId` (Apple Developer >
      Membership details), `api.domain`, brand colors, map reference latitude
      and default center, campuses, Scripture.
- [ ] From the repo root, run `pnpm run church:apply`. It regenerates
      `PrayerWalk/Config/ChurchConfig.swift` and `Config/Church.xcconfig` and
      copies `content/*.json` into `PrayerWalk/Resources/Data/`. Commit the
      result.
- [ ] Replace the placeholder icon: `PrayerWalk/Resources/Assets.xcassets/AppIcon.appiconset/icon-1024.png`
      (1024 x 1024 PNG, no transparency) and the launch icon
      (`LaunchIcon.imageset`, 240 and 360 px). If you changed
      `brand.background`, also change `LaunchBackground.colorset`.
- [ ] Set `privacy.effectiveDate` (and `privacy.hostingProvider` if you don't
      host on Railway) in `lib/church-config/church.json`, then run
      `pnpm run church:apply`. Until the date is set the legal screen shows
      "not yet set".
- [ ] Optional: add read-aloud recordings to `PrayerWalk/Resources/Audio/`
      (see the README there).
- [ ] The server is deployed at `https://[api.domain]` and serves the API,
      `/privacy/` and `/privacy/support/`. Open both pages in a browser and
      read them (the privacy site is a single-page app, so a 200 alone proves
      nothing). Run the smoke test from the repo root:

```bash
DOMAIN=[api.domain] bash artifacts/api-server/scripts/smoke-test.sh
```

## 2. Accounts, contacts and legal

- [ ] **Church:** Approve the privacy policy (in-app and public page).
- [ ] **Church:** Confirm someone reads `[privacyEmail]` and `[supportEmail]`.
      Send each a test email.
- [ ] **Church:** Confirm the exact legal entity name for the copyright line.
- [ ] **Church:** Decide whether you will use contact details for follow-up.
      The manifest and labels declare Name, Email and Phone for "Developer's
      Advertising or Marketing". If not, remove that purpose from
      `PrayerWalk/Resources/PrivacyInfo.xcprivacy`, the labels and the policy.
- [ ] **Church:** Name who reviews submitted stories at `/review/stories` and
      set `STORY_REVIEW_PASSWORD` on the server.
- [ ] **Church:** Pick the App Review contact: first name, last name, phone
      with country code, and an email someone reads.

## 3. App Store Connect record

- [ ] In Apple Developer > Identifiers, register the bundle ID from
      `app.iosBundleId`. No extra capabilities are needed (background location
      is an Info.plist mode, not a capability).
- [ ] In App Store Connect > Apps, create a new app with that bundle ID, name
      `[App name]`, primary language, and SKU `[any unique string]`.
- [ ] Create an App Store Connect API key (Users and Access > Integrations)
      with the App Manager or Admin role if you want command-line signing and
      upload. Keep the `.p8` file in `~/.appstoreconnect/private_keys/`.
      Never put it in the repo.

## 4. Archive and upload

All commands run from `artifacts/prayer-walk-ios`. Install XcodeGen first
(`brew install xcodegen`).

- [ ] Set the version: `MARKETING_VERSION` (starts at `1.0.0`) and
      `CURRENT_PROJECT_VERSION` (starts at `1`; raise it for every upload) in
      `project.yml`.
- [ ] Generate the project and run the tests:

```bash
xcodegen generate
xcodebuild test -scheme PrayerWalk -destination 'platform=iOS Simulator,name=iPhone 17 Pro'
```

- [ ] Archive. Signing is automatic with the team from `app.appleTeamId`.
      Either open `PrayerWalk.xcodeproj` and use Product > Archive, or:

```bash
xcodebuild -scheme PrayerWalk -configuration Release \
  -destination 'generic/platform=iOS' \
  -archivePath build/PrayerWalk.xcarchive archive \
  -allowProvisioningUpdates \
  -authenticationKeyPath ~/.appstoreconnect/private_keys/AuthKey_[KEY_ID].p8 \
  -authenticationKeyID [KEY_ID] \
  -authenticationKeyIssuerID [ISSUER_ID]
```

- [ ] Export a signed App Store `.ipa` with [ExportOptions.plist](./ExportOptions.plist).
      It has no team ID: automatic signing uses the archive's team. If export
      fails with a certificate error, open Xcode > Settings > Accounts, sign
      in to your team, and add an "Apple Distribution" certificate under
      Manage Certificates, then run it again.

```bash
xcodebuild -exportArchive \
  -archivePath build/PrayerWalk.xcarchive \
  -exportPath build/export \
  -exportOptionsPlist ExportOptions.plist \
  -allowProvisioningUpdates \
  -authenticationKeyPath ~/.appstoreconnect/private_keys/AuthKey_[KEY_ID].p8 \
  -authenticationKeyID [KEY_ID] \
  -authenticationKeyIssuerID [ISSUER_ID]
```

- [ ] Validate, then upload (or upload from Xcode Organizer instead):

```bash
xcrun altool --validate-app -f build/export/PrayerWalk.ipa -t ios --api-key [KEY_ID] --api-issuer [ISSUER_ID]
xcrun altool --upload-app   -f build/export/PrayerWalk.ipa -t ios --api-key [KEY_ID] --api-issuer [ISSUER_ID]
```

  Another way: set `destination` to `upload` in `ExportOptions.plist` and the
  export step uploads directly.

- [ ] In App Store Connect > TestFlight, wait for processing (about 15 to 30
      minutes), answer the export compliance question if asked (exempt, HTTPS
      only), and add testers.

## 5. Test the TestFlight build on a real iPhone

The simulator cannot test a moving walk or a locked phone, so this is required.

- [ ] Fresh install: tap "Continue without signing in" and pick a campus. Try
      each kind of campus you have (for example an online campus).
- [ ] Sign up with a birth date under 13: the app shows the age notice and
      still lets you walk. (Use a second device or reinstall afterwards; the
      notice is remembered on the device.)
- [ ] Location denied: tap Begin Walk and choose Don't Allow. The app explains
      and does not start a walk. Turn location on in Settings, return, and
      start a walk.
- [ ] Recenter with location denied shows an explanation.
- [ ] Walk outside for 20 minutes or more with the phone locked for most of it.
      The blue location pill shows while locked. Unlock at the end: the route
      covers the whole walk.
- [ ] Pause, lock the phone, walk a block, unlock and resume. The paused
      stretch is not recorded and the blue pill was gone while paused.
- [ ] Force-quit mid-walk, reopen, and confirm the walk resumes with its time
      and route.
- [ ] With no walk running, lock the phone for a few minutes. No blue pill and
      no location arrow in Control Center.
- [ ] Open prayer prompts during a walk. If you added recordings, try
      read-aloud and switch tabs to confirm it stops. If you didn't, there is
      no listen button.
- [ ] End the walk, type a reflection (the keyboard does not cover the box),
      save. The walk shows on the map, in My Walks and in stats.
- [ ] Offline save: airplane mode near the end of a walk, end and save, turn
      airplane mode off. The walk uploads without restarting the app.
- [ ] Passages in airplane mode show full text and the Scripture notice.
- [ ] Pan to your area and confirm community hexes show (they refresh every
      10 minutes, not on save).
- [ ] Share a story, approve it at `https://[api.domain]/review/stories`, and
      see it in the Stories tab. Report it from another device: it comes down.
- [ ] Sign up with a 121-character name. The form says the name is too long.
- [ ] Profile > Privacy & Legal shows your church name, emails, the effective
      date and the Scripture credit.
- [ ] Profile > Delete Account. The app returns to the sign-up screen. Do this
      last.

If anything fails, fix it, raise the build number and repeat step 4.

## 6. Screenshots

Apple requires the 6.9-inch iPhone size (1320 x 2868 or 1290 x 2796). The app
is iPhone only, so no iPad screenshots.

- [ ] Boot "iPhone 17 Pro Max", install a Release build, and set the status
      bar and a location in your area (`map.defaultCenter` works):

```bash
xcrun simctl status_bar booted override --time 9:41 --batteryState charged --batteryLevel 100 --cellularBars 4 --wifiBars 3
xcrun simctl location booted set [lat],[lng]
```

- [ ] For the walk shot, play a short route through your area:

```bash
xcrun simctl location booted start --speed=1.4 [lat1],[lng1] [lat2],[lng2] [lat3],[lng3]
```

- [ ] Capture each screen with
      `xcrun simctl io booted screenshot screenshots/6.9-inch/<name>.png`.
      A good set: 01 coverage map, 02 active walk, 03 prayer prompts, 04 walk
      summary (empty reflection), 05 a Bible passage, 06 Stories or profile.
- [ ] The coverage map shot needs real community coverage, so take it after a
      few people have walked with a TestFlight build.
- [ ] Look at each image full size: light status bar text, no permission
      sheets, spinners, keyboards or personal details, and no place names
      that don't match the map. Then check sizes from `artifacts/prayer-walk`:

```bash
node scripts/validate-store-screenshots.cjs ../prayer-walk-ios/screenshots/6.9-inch
```

## 7. Fill in App Store Connect

- [ ] Work down the listing file: name, subtitle, categories, copyright,
      privacy policy URL (`https://[api.domain]/privacy/`), support URL
      (`https://[api.domain]/privacy/support/`), promotional text,
      description, keywords.
- [ ] Upload the screenshots to the 6.9-inch iPhone slot.
- [ ] Pricing and Availability: Free. Pick the countries you will support
      (check local privacy and religious-content rules for each). Turn off
      availability on Apple silicon Macs and Apple Vision Pro.
- [ ] App Review Information: sign-in not required, your contact, and the
      review notes block from the listing (explain background location and
      Stories moderation).
- [ ] Age rating: answer the questionnaire honestly. Stories are user content
      that staff review before anyone sees it.
- [ ] Content rights: you have the rights to everything in the app (the
      Scripture translation, any recordings, Apple Maps).
- [ ] App Privacy: enter the labels exactly as listed. Tracking: No. They
      must match `PrayerWalk/Resources/PrivacyInfo.xcprivacy`.

## 8. Submit

- [ ] Pick the build you tested in step 5.
- [ ] Version Release: "Manually release this version" if you want to pick
      the day.
- [ ] Add for Review, then Submit.
- [ ] Watch for questions from Apple. If they need a change, fix it and repeat
      step 4 with a new build number.
- [ ] After approval, release when the church is ready.
