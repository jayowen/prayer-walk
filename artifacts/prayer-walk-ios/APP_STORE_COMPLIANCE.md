# App Store compliance notes: Swift (iPhone) app

What this app does that App Review cares about, where it lives in the code,
and what you must keep consistent when you change it. Use it as a checklist
before every submission. Fill in the blanks marked `[...]` for your church.

The step-by-step release process is in [LAUNCH-CHECKLIST.md](./LAUNCH-CHECKLIST.md).
The paste-ready listing text (description, keywords, review notes, privacy
labels) is in [../prayer-walk/APP_STORE_LISTING.md](../prayer-walk/APP_STORE_LISTING.md).

This document describes the source and build settings. It does not certify
TestFlight behavior or Apple's decision.

---

## Check the built app

Build a Release archive, then confirm each row against the `.app` (Xcode >
Organizer > the archive > Show in Finder > Show Package Contents, or
`plutil -p PrayerWalk.app/Info.plist`).

| Check                     | Expected                                                                                               |
| ------------------------- | ------------------------------------------------------------------------------------------------------ |
| Bundle ID, version, build | `app.iosBundleId` from church.json; `MARKETING_VERSION` / `CURRENT_PROJECT_VERSION` from `project.yml` |
| Build number              | Higher than every build already uploaded for this version in App Store Connect                         |
| Display name              | `app.name` from church.json (`CFBundleDisplayName` = `$(APP_DISPLAY_NAME)`)                            |
| Devices                   | iPhone only (`UIDeviceFamily` = 1), portrait only                                                      |
| Minimum iOS               | 17.0                                                                                                   |
| Appearance                | `UIUserInterfaceStyle` Dark, light status bar text                                                     |
| Launch screen             | `UILaunchScreen` with the `LaunchBackground` color and the `LaunchIcon` image                          |
| App icon                  | 1024 x 1024 PNG, no transparency (no alpha channel)                                                    |
| Location permission       | When In Use only. No Always key                                                                        |
| Background modes          | Exactly `location`                                                                                     |
| Other permission keys     | None. No camera, photos, microphone, contacts, motion, tracking or Face ID                             |
| Encryption                | `ITSAppUsesNonExemptEncryption` = false. Standard HTTPS only                                           |
| App Transport Security    | No `NSAppTransportSecurity` key, so iOS allows HTTPS only                                              |
| URL scheme                | `app.scheme` from church.json. No code reads incoming links; it only opens the app                     |
| Privacy manifest          | `PrivacyInfo.xcprivacy` in the bundle. Tracking false, no tracking domains                             |
| Server address            | Only `https://<api.domain>` from church.json in the binary                                             |
| Secrets                   | No API keys, passwords or tokens in the binary or bundle                                               |
| Debug UI                  | The error-details button exists only in Debug builds                                                   |
| Placeholder text          | No "not yet set" date, `example.org`, TODO or test text shown to users                               |
| Release build settings    | `-O` whole module, testability off, dead code stripped, dSYM on, product validation on                 |
| Unit tests                | `xcodebuild test -scheme PrayerWalk` passes                                                            |

---

## App Review guidelines

### 2.5.4 Background location

- `Info.plist` asks only for When In Use. The text says location is used
  during a walk, including while the screen is locked, and never otherwise.
- `UIBackgroundModes` is exactly `location`. No audio, fetch or processing
  modes. (Read-aloud plays only while the app is open; it does not need the
  audio background mode.)
- `WalkRecorder` turns on background updates only inside `startUpdates()`,
  which runs only when a walk starts or resumes. It sets
  `showsBackgroundLocationIndicator = true`, so the blue pill shows.
- Any move out of recording (pause, end, discard, account deletion) stops
  updates and turns background updates off. At launch,
  `stopUpdatesIfIdle()` stops anything left running.
- No significant-location-change or region monitoring.
- The permission prompt appears only when the walker taps Begin Walk or
  Recenter, never at launch.
- The walk screen says: "Your walk keeps recording when your phone is locked."
- Say all of this in the App Review notes (the listing file has a template).

### 5.1.1 Data collection and account deletion

- Sign-up is optional. "Continue without signing in" is on the first screen
  and every feature works as a guest.
- The sign-up form links to the privacy policy.
- A profile needs a birth date at or over 13; hosting a group walk needs 18
  (`AgePolicy`). Under-age devices see a neutral notice and can still walk.
- **Account deletion is in the app:** Profile > Delete Account, with a
  confirmation. The server deletes the profile, walks, routes, reflections and
  stories. The app then wipes local walks, the saved queue and the device ID.
  If the network drops mid-delete, the app asks the server whether the account
  is gone before it says anything.
- Privacy & Legal opens from the sign-up screen and from Profile.

### 5.1.2 Data use and sharing

- No ads, analytics, crash reporting or third-party SDKs. The app talks only
  to its own server and Apple Maps.
- No advertising ID. No tracking. The privacy manifest says tracking is false.

### 1.2 User-generated content (Stories)

- Walkers accept posting guidelines before sharing (`StoryRules`).
- Every story is reviewed by staff before it appears (`/review/stories` on
  the server, enabled by `STORY_REVIEW_PASSWORD`).
- Walkers can report a story and block its author from the app.
- Make sure someone on staff actually reviews stories and reports, and say so
  in the review notes.

### 4.0 Design

- iPhone only, portrait only, dark mode only. `project.yml` sets
  `TARGETED_DEVICE_FAMILY` = 1 at the target level on purpose: XcodeGen's app
  preset otherwise makes a universal iPhone and iPad app, which needs iPad
  screenshots and an iPad layout review.

### 2.1 Completeness

- No placeholder or debug text in the Release binary. Fill in church.json
  (including `privacy.effectiveDate`) and run `pnpm run church:apply` before you build.
- Offline states show a message and Try Again.
- Server errors show plain messages, never raw HTTP text.
- Read-aloud buttons appear only when a recording is bundled
  (`PrayerWalk/Resources/Audio/README.md`), so there is never a dead button.

### 2.3 Metadata accuracy

The listing must match what the app actually has: the number of prayer prompts
and Bible passages in `content/`, read-aloud only if you added recordings, the
map layers, streaks, offline save, locked-phone recording, Stories, Delete
Account, and the Scripture credit (`scripture.notice` in church.json) on the
Passages screen and in Privacy & Legal.

Screenshots must come from this app and show real places in your area. A
banner or campaign that names one city over a map of another city fails 2.3.1.

### 4.2 Minimum functionality

Native maps, GPS walk recording, coverage hexes, bundled prompts and
Scripture, offline queue, stats and Stories. Well past a web wrapper.

---

## Privacy manifest vs. what the code does

`PrayerWalk/Resources/PrivacyInfo.xcprivacy`

**Required-reason APIs**

| API          | Used by                                                                                     | Reason                       |
| ------------ | ------------------------------------------------------------------------------------------- | ---------------------------- |
| UserDefaults | Registration status, upload flags, a fallback copy of the device ID when the Keychain fails | CA92.1 (this app's own data) |

The Swift code does not read file timestamps, disk space or boot time. If new
code does, add the matching required-reason entry.

**Collected data** (all linked to the person, none used for tracking)

| Data type          | Why                                         | Purpose                                                 |
| ------------------ | ------------------------------------------- | ------------------------------------------------------- |
| Name, Email, Phone | Optional sign-up                            | App Functionality, Developer's Advertising or Marketing |
| Physical Address   | ZIP or postal code                          | App Functionality                                       |
| Coarse Location    | ZIP or postal code                          | App Functionality                                       |
| Precise Location   | Walk route                                  | App Functionality                                       |
| Other User Content | Private reflections and shared stories      | App Functionality                                       |
| Device ID          | Random app-made ID sent with each request   | App Functionality                                       |
| Other Data Types   | Date of birth (13+ to sign up, 18+ to host) | App Functionality                                       |

"Developer's Advertising or Marketing" is there because the template assumes
the church follows up with people who sign up. If `[Church name]` will not do
that, remove it from the manifest, the App Privacy labels and the privacy
policy together.

---

## Security

| Area                  | What the app does                                                                                                                         |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Transport             | HTTPS only. No ATS exceptions. Ephemeral session, no cache, no cookies, 25 second timeout                                                 |
| Release server guard  | Release builds fall back to `ChurchConfig.apiBaseURL` if the build setting points at localhost, a LAN address, `.local`, ngrok or plain HTTP |
| Debug server override | `-PWAPIBaseURL <url>` launch argument works only in Debug builds                                                                          |
| Device ID             | The ID is the only credential. Stored in the Keychain, readable after first unlock                                                        |
| Keychain choice       | Not "this device only", so it moves to a new phone through an encrypted backup and walkers keep their walks                              |
| Logging               | No `print`, `os_log`, `Logger` or `NSLog` in the app. Emails, IDs and routes are never logged. Keep it that way                           |
| Server errors         | Raw server text is kept only in the local upload queue. Walkers see plain messages                                                        |
| Input limits          | Name 120, email 254, phone 10 digits (US) or + international, ZIP/postal 10 characters, reflection 5,000, story 1,000. Matches the server |
| Bundle contents       | Fonts, icons, the content JSON files (prompts, passages, passage text, guide) and any recordings you add                                 |

---

## Before each submission

- **Build number.** Raise `CURRENT_PROJECT_VERSION` in `project.yml` for every
  upload, and `MARKETING_VERSION` for each new App Store version.
- **Mac and Vision Pro.** In App Store Connect > Pricing and Availability,
  turn off availability on Apple silicon Macs and Apple Vision Pro. A walk app
  needs a phone's GPS.
- **Church approvals.** `[Church name]` approves the privacy wording and
  names the App Review contact.
- **Scripture rights.** The template ships the Berean Standard Bible (public
  domain). If you switch translations, make sure you have permission to
  bundle the text in an app, and update `scripture` in church.json and
  `content/passage-text.json`.

## Keep these consistent

The in-app policy (`PrayerWalk/Views/Legal/LegalView.swift`), the Expo app's
`app/legal.tsx`, the public policy (`artifacts/privacy-policy`), the privacy
manifest and the App Privacy labels in the listing must all say the same thing.
