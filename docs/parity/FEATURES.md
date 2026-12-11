# Prayer Walk: feature spec for the SwiftUI app

Source of truth: `artifacts/prayer-walk` (Expo SDK 54, React Native 0.81.5, expo-router 6). The Swift app in `artifacts/prayer-walk-ios` was built against this spec. Church-specific values (names, colors, campuses, map center, scripture translation, API domain) come from `lib/church-config/church.json`; run `pnpm run church:apply` after editing it.
Every path below is relative to `artifacts/prayer-walk/` unless it starts with `lib/` at the repo root (shared workspace libs are written as `@workspace/...`).

This is the parity checklist between the two apps. Each item marked `[ ]` should exist in the Swift app or be a written decision to drop it. Section 15 lists inconsistencies found in the Expo app; `DECISIONS.md` records how the Swift app handles each one.

---

## 0. App identity and platform facts

| Item                     | Value                                                                                                                                                                    | Source                        |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------- |
| Display name             | `app.name` in `church.json` (Swift: `APP_DISPLAY_NAME` in `Config/Church.xcconfig`)                                                    | `app.json` `expo.name`        |
| Bundle id                | `app.iosBundleId` in `church.json`. Use the same id for both apps only if one is meant to replace the other (Keychain and stored data carry over). | `app.json`                    |
| Marketing version        | `1.0.0`                                                                                                                              | `app.json`                    |
| Build number             | Expo: managed remotely by EAS (`appVersionSource: remote`, `autoIncrement`). Swift: `CURRENT_PROJECT_VERSION`, starts at 1. Each upload needs a higher number than the last one for that bundle id. | `eas.json`, `project.yml`     |
| URL scheme               | `app.scheme` in `church.json` (Swift: `APP_URL_SCHEME`). expo-router registers it; no code reads incoming URLs.                                 | `app.json` `scheme`           |
| Orientation              | Portrait only                                                                                                                        | `app.json`                    |
| Devices                  | iPhone only (`supportsTablet: false`, so `UIDeviceFamily = [1]`)                                                                     | `app.json`                    |
| Appearance               | Forced dark (`userInterfaceStyle: "dark"`, so `UIUserInterfaceStyle = Dark`)                                                         | `app.json`                    |
| New Architecture         | on (irrelevant for Swift)                                                                                                            |                               |
| API base URL             | `https://<api.domain>` + `/api/...`. Expo builds it from `EXPO_PUBLIC_DOMAIN`; `https://` is prefixed unless the value already starts with `http`. Swift reads `APIBaseURL` from Info.plist (`API_BASE_URL` in the xcconfig). | `eas.json`, `app/_layout.tsx` |
| Privacy policy URL       | `https://<api.domain>/privacy/`                                                                                                      | `APP_STORE_LISTING.md`        |
| Support URL              | `https://<api.domain>/privacy/support/`                                                                                              | `APP_STORE_LISTING.md`        |
| Contact email in app     | `church.privacyEmail` in `church.json`                                                                                                    | `app/legal.tsx`               |

### 0.1 Info.plist keys the Swift target must ship

- [ ] `CFBundleDisplayName` = `$(APP_DISPLAY_NAME)` (`app.name` from `church.json`)
- [ ] `NSLocationWhenInUseUsageDescription` = `This app uses your location during an active prayer walk, including while your screen is locked, to draw your route and mark the neighborhoods you pray over. Location is never used when no walk is running.` (keep the words "locked" and "no walk"; the Expo preflight requires them)
- [ ] NO `NSLocationAlwaysUsageDescription`, NO `NSLocationAlwaysAndWhenInUseUsageDescription` (Always is never requested)
- [ ] NO `NSFaceIDUsageDescription` (secure-store plugin set `faceIDPermission: false`)
- [ ] NO camera, microphone, photo-library keys
- [ ] `UIBackgroundModes` = exactly `["location"]` (no `fetch`; `lib/config-plugins/with-location-background-mode-only.js` strips it today)
- [ ] `ITSAppUsesNonExemptEncryption` = `false`
- [ ] `UIUserInterfaceStyle` = `Dark`
- [ ] `UISupportedInterfaceOrientations` = portrait only
- [ ] `CFBundleURLTypes` with scheme `$(APP_URL_SCHEME)`
- [ ] `UIAppFonts` listing the four Inter TTFs (section 0.3)
- [ ] Launch screen: background `#212125` (the `LaunchBackground` color set; change it by hand if you change `brand.background`), centered app icon image, "contain" (section 0.2)

### 0.2 Privacy manifest (`PrivacyInfo.xcprivacy`), copy exactly from `app.json` `ios.privacyManifests`

- `NSPrivacyTracking` false, `NSPrivacyTrackingDomains` []
- Accessed API types and reasons: UserDefaults `CA92.1`; FileTimestamp `C617.1`; SystemBootTime `35F9.1`; DiskSpace `E174.1`. Re-check which of these the Swift app really uses; keep UserDefaults and FileTimestamp at minimum.
- Collected data types, all Linked = true, Tracking = false:
  - Name: AppFunctionality, DeveloperAdvertising
  - EmailAddress: AppFunctionality, DeveloperAdvertising
  - PhoneNumber: AppFunctionality, DeveloperAdvertising
  - PhysicalAddress: AppFunctionality
  - CoarseLocation: AppFunctionality
  - PreciseLocation: AppFunctionality
  - OtherUserContent: AppFunctionality
  - DeviceID: AppFunctionality
- These must match `APP_STORE_LISTING.md` nutrition labels, `app/legal.tsx`, and the web policy (`artifacts/privacy-policy/src/App.tsx`).

### 0.3 Assets

| Asset                 | Path                                                                                                                                             | Notes                                                                                                                                                                                          |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| App icon              | `assets/images/icon.png`                                                                                                                         | 1024 x 1024, opaque RGB, no alpha. Use as the single-size AppIcon.                                                                                                                             |
| Splash image          | same `assets/images/icon.png`                                                                                                                    | Shown centered, `resizeMode: contain`, on `#212125`. Splash is held until fonts load (`SplashScreen.preventAutoHideAsync` then `hideAsync` when fonts load or fail).                           |
| Favicon (web only)    | `assets/images/favicon.png`                                                                                                                      | 256 x 256. Not needed in Swift.                                                                                                                                                                |
| Fonts                 | `node_modules/.pnpm/@expo-google-fonts+inter@0.4.2/node_modules/@expo-google-fonts/inter/{400Regular,500Medium,600SemiBold,700Bold}/Inter_*.ttf` | Bundled, never fetched over the network. PostScript names: `Inter_400Regular` etc. are Expo aliases; in Swift register the files and use the real family `Inter` with weights 400/500/600/700. |
| Icons                 | Feather (`@expo/vector-icons`) on the classic tab path and inside screens; SF Symbols for tab icons on iOS                                       | Map each Feather glyph to an SF Symbol (table in section 2.6).                                                                                                                                 |

### 0.4 No analytics, no crash reporting, no notifications

- [ ] No analytics SDK, no crash SDK, no ad id, no tracking (stated in `APP_STORE_COMPLIANCE.md` "Privacy facts"). Do not add any without updating all privacy surfaces.
- [ ] No push or local notifications on iOS. (Android has a foreground-service notification: title `Prayer walk in progress`, body `Recording your route until you end the walk.`, color `accent`. iOS-only rebuild does not need it.)
- [ ] Deep links: only the `prayer-walk://` scheme exists. Expo Router would map `prayer-walk://walk`, `prayer-walk://legal`, etc. to routes, but nothing in the app or listing sends such links. Decision: register the scheme and open the root; route handling optional.

---

## 1. Design system (exact values)

Source: `constants/colors.ts` (light and dark sets are identical; app is dark only), `components/*.tsx`.

### 1.1 Color tokens

| Token                                                                                                                                 | Hex                                                                         | Use                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `text` / `foreground` / `cardForeground` / `primaryForeground` / `secondaryForeground` / `accentForeground` / `destructiveForeground` | `#F9F7F4`                                                                   | All default text and icons                                                                                          |
| `background`                                                                                                                          | `#212125`                                                                   | Screen background, map container fallback, splash                                                                   |
| `card`                                                                                                                                | `#2C2C31`                                                                   | Cards, sheets, modals, secondary buttons, map chips, recenter button                                                |
| `primary` / `accent` / `destructive`                                                                                                  | `brand.accent`                                                              | Primary buttons, active pills, campaign bar fill, route line, status dot, Begin Walk                                |
| `accentLight`                                                                                                                         | `brand.accentLight`                                                         | Fill/border only (too low contrast for text). `Text color="accentLight"` renders `accentText` instead.                      |
| `accentText`                                                                                                                          | `brand.accentText`                                                          | Text-safe accent: errors, links, stat numbers on Profile, theme caption on Passages, Delete Account row                |
| `secondary` / `muted` / `border` / `input`                                                                                            | `#414042`                                                                   | Secondary surfaces (segmented control bg, party pill, notices), borders, dividers, sheet handle, campaign bar track |
| `mutedForeground`                                                                                                                     | `#9A9AA0` (`brand.muted`)                                                   | Muted text, placeholder text, inactive tab tint, chevrons                                                           |
| Prompt gold                                                                                                                           | `#C9A87C`                                                                   | Walk prompts carousel accents                                                                                       |
| Prompt gold border (inactive pill, hairline)                                                                                          | `rgba(201,168,124,0.3)`                                                     |                                                                                                                     |
| Prompt scripture ref                                                                                                                  | `rgba(201,168,124,0.8)`                                                     |                                                                                                                     |
| Prompt body                                                                                                                           | `rgba(249,247,244,0.8)`                                                     |                                                                                                                     |
| Prompt gradient                                                                                                                       | `#1A1520` -> `#110E18` -> `#0A080E` (top to bottom, LinearGradient default) |                                                                                                                     |
| Modal/sheet backdrop                                                                                                                  | `rgba(0,0,0,0.6)`                                                           |                                                                                                                     |
| Campus row divider (Profile picker)                                                                                                   | `#414042` hairline                                                          |                                                                                                                     |
| Community hex fill                                                                                                                    | `rgba(50,120,200,alpha)`                                                    | see 9.2                                                                                                             |
| Personal hex fill                                                                                                                     | `rgba(180,50,35,alpha)`                                                     | see 9.2                                                                                                             |
| Legend swatch, My walks                                                                                                               | `rgba(180,50,35,0.85)`                                                      |                                                                                                                     |
| Legend swatch, Community                                                                                                              | `rgba(50,120,200,0.85)`                                                     |                                                                                                                     |
| Live/summary walk hex                                                                                                                 | fill `accent at 0.3 opacity`, stroke `accent at 0.6 opacity`, width 1           |                                                                                                                     |
| Route polyline                                                                                                                        | `accent`, width 4                                                          |                                                                                                                     |
| Begin Walk shadow                                                                                                                     | color `accent`, offset (0,4), opacity 0.4, radius 12                       |                                                                                                                     |
| Generic shadow                                                                                                                        | `#000`, offset (0,2), opacity 0.25, radius 4 (chips, recenter)              |                                                                                                                     |

### 1.2 Radii

`sheet` 24, `card` 16, `button` 12, `full` 9999.

### 1.3 Typography (`components/Text.tsx`)

| Variant          | Size / line height | Font      |
| ---------------- | ------------------ | --------- |
| `h1`             | 32 / 40            | Inter 700 |
| `h2`             | 24 / 32            | Inter 600 |
| `h3`             | 20 / 28            | Inter 600 |
| `body` (default) | 16 / 24            | Inter 400 |
| `bodySm`         | 14 / 20            | Inter 400 |
| `caption`        | 12 / 16            | Inter 500 |

`weight` overrides family: regular 400, medium 500, semibold 600, bold 700. Colors: `default` = `#F9F7F4`, `muted` = `#9A9AA0`, `accent` = `accent`, `accentLight` and `accentText` = `accentText`.

- [ ] Dynamic Type must keep working. Stat numbers cap growth at `maxFontSizeMultiplier = 1.4` (Walks cards, Community Stats, Profile stat cards, Walk screen stats, Summary stats).

### 1.4 Components

- **Button** (`components/Button.tsx`): Pressable, row, centered. Variants: `primary` bg `accent`, label `#F9F7F4` weight 600; `secondary` bg `#2C2C31`, label weight 500; `outline` transparent, 1 pt border `#414042`; `ghost` transparent. Sizes: `default` padding 14 x 24; `sm` 8 x 16; `lg` 18 x 32; `icon` 44 x 44. Radius 12. Label 16 pt Inter 600 centered. Disabled opacity 0.5; pressed opacity 0.8. Accessibility role button, label = `label`, state disabled.
- **Card**: bg `#2C2C31`, radius 16, padding 16, clips. `elevated` variant shadow (unused).
- **Pill**: row, padding 8 x 16, gap 6, radius full; active bg `accent` text `#F9F7F4`, inactive bg `#414042` text `#F9F7F4`; text `bodySm` medium. Pressed opacity 0.8. A11y role button, selected state.
- **Modal** (custom alert, never `Alert.alert`): fade animation, transparent, centered card max width 400, padding 24, bg `#2C2C31`, radius 24, shadow (0,4) 0.25 r16. Backdrop `rgba(0,0,0,0.6)` taps close when `onClose` exists; backdrop hidden from VoiceOver; content `accessibilityViewIsModal`, escape gesture calls `onClose`.
- **Sheet** (bottom sheet): slide animation, transparent, full width, max height 90% (`components/Sheet.tsx`), top radii 24, bg `#2C2C31`, bottom padding max(safe bottom, 16), handle 40 x 4 radius 2 `#414042` with 12 pt vertical padding. Backdrop tap and escape gesture close.
- **KeyboardAwareScrollView**: forms scroll the focused field above the keyboard; `keyboardShouldPersistTaps="handled"`. Summary passes `bottomOffset = 32`.
- **ErrorBoundary + ErrorFallback**: wraps the whole app. Fallback: title `Something went wrong` (28 pt bold, lh 40), message `Please reload the app to continue.` (16 pt, muted), button `Try Again` (bg primary, radius 8, min width 200) which reloads the app (falls back to resetting the boundary). Dev only: top-right 44 x 44 button `View error details` opening a sheet `Error Details` with monospace (Menlo 12/18) message plus stack, close label `Close error details`. Swift: a top-level crash/recovery screen is not possible the same way; provide equivalent "Something went wrong / Try Again" for unrecoverable view state errors if feasible, else document as dropped.
- **Pressables only** (no opacity-touchable), **no emojis** in UI.

---

## 2. Navigation map

Root stack (`app/_layout.tsx`), headers hidden everywhere:

| Route          | Presentation           | Swipe-back                         |
| -------------- | ---------------------- | ---------------------------------- |
| `(tabs)`       | root                   | n/a                                |
| `walk`         | push (full screen)     | disabled (`gestureEnabled: false`) |
| `walk-prompts` | modal (iOS page sheet) | default (swipe down closes)        |
| `walk-summary` | push                   | disabled                           |
| `register`     | push/replace           | disabled                           |
| `onboarding`   | push/replace           | disabled                           |
| `legal`        | modal (page sheet)     | default                            |
| `+not-found`   | fallback               |                                    |

### 2.1 Flows

- Launch -> tabs. Map tab loads `GET /users/me`. If it loads and `campusId` is empty: read `prayer-walk-registration-status`; null -> `replace('/register')`; `registered` or `skipped` -> `replace('/onboarding')`.
- Register -> Get Started (success) or "Continue without signing in" -> `replace('/onboarding')`.
- Onboarding -> Continue (success) -> `replace('/(tabs)')`.
- Map tab Begin Walk -> `push('/walk')` (or the resume prompt if a walk exists).
- Walk -> Prayer Prompts -> `push('/walk-prompts')` modal.
- Walk -> End Walk confirm -> `replace('/walk-summary')`.
- Walk -> Close (X) -> Discard confirm -> `back()`.
- Summary -> Done / Discard -> `dismissTo('/(tabs)')` (pop back to the existing tab bar, never stack a new one).
- Profile -> Privacy & Legal -> `push('/legal')`; Register -> privacy link -> `push('/legal')`.
- Profile -> Delete Account success -> `replace('/register')`.
- iOS rule: a second modal cannot present while one is animating out. Both Map tab and Walk wait `MODAL_DISMISS_DELAY_MS = 350` ms after closing a modal or sheet before navigating or opening the next one. SwiftUI: sequence sheets with `onDismiss` or a short delay.

### 2.2 Tabs (`app/(tabs)/_layout.tsx`)

Four tabs in this order:

| Tab     | Label     | SF Symbol (default / selected) | Feather (classic non-iOS) |
| ------- | --------- | ------------------------------ | ------------------------- |
| index   | `Map`     | `map` / `map.fill`             | `map`                     |
| prompts | `Prompts` | `book` / `book.fill`           | `book`                    |
| walks   | `Walks`   | `figure.walk` / `figure.walk`  | `activity`                |
| profile | `Profile` | `person` / `person.fill`       | `user`                    |

- iOS 26 with Liquid Glass available: system native tabs, no custom colors (system glass look).
- Older iOS: classic tab bar, absolute (drawn over content), transparent with `BlurView` intensity 100 tint dark, no top border, active tint `accent`, inactive `#9A9AA0`, SF Symbol size 24.
- Tab bar height assumed 49 pt above the home indicator (Map tab layout math).
- Tabs stay mounted when switching (affects the read-aloud stop rule, section 8).
- [ ] SwiftUI `TabView` gives Liquid Glass on iOS 26 automatically; on older iOS set tint `accent`, unselected `#9A9AA0`, blurred bar.

### 2.3 Not-found screen

Title `Oops!`, text `This screen doesn't exist.` (20 pt bold), link `Go to home screen!` (14 pt, `accent`) to `/`. Only reachable through bad deep links; optional in Swift.

---

## 3. Map tab (`app/(tabs)/index.tsx`)

Purpose: home screen. Shows the shared community coverage map and the member's own coverage as hexes, the active campaign progress, and the Begin Walk button.

### 3.1 Layout (top to bottom)

- Full-screen Apple map: `mapType = mutedStandard`, dark interface style, no compass, no my-location button, blue dot only once foreground permission is already granted (never let the blue-dot layer raise the prompt). Container bg `#212125`.
- Top chrome (absolute, left/right 16, top = safe top + 8, centered, max width 400):
  1. Connection error card (only when `GET /users/me` failed and is not refetching), `testID home-connection-error`, padding 16, margin bottom 10:
     - `Can't reach Prayer Walk` (bodySm semibold)
     - `Your walks are saved on this device and will sync once you're back online.` (caption muted)
     - Button `TRY AGAIN` (caption bold, bg `accent`, radius full, padding 8 x 16), a11y label `Retry connection`, refetches the user.
  2. Campaign card (section 3.3).
  3. Legend row (gap 8, margin top 10): two toggle chips, bg `#2C2C31`, radius full, padding 6 x 12, gap 6, shadow; off state opacity 0.45. Each has a 12 x 12 swatch radius 3 and caption semibold label.
     - `My walks` (swatch `rgba(180,50,35,0.85)`), a11y `My walks layer`, role toggle, `testID legend-my-walks`. Toggles personal layer.
     - `Community` (swatch `rgba(50,120,200,0.85)`), a11y `Community walks layer`, `testID legend-community`. Toggles community layer.
     - Both layers default ON. State is not persisted.
- Bottom chrome (absolute, left/right 16, bottom = safe bottom + 49 + 16, centered, gap 16):
  1. Recenter button: 44 x 44 circle, `#2C2C31`, Feather `navigation` 20 pt, aligned right, a11y `Recenter map`, `testID recenter-button`.
  2. Walk-in-progress card (only when the store `isTracking`), `testID walk-in-progress-card`, max width 400, padding 16:
     - `Walk in progress` (bodySm semibold)
     - caption muted: `Started <time>` + one of `. Recording stopped when the app closed.` (interrupted) / `. Paused.` (paused) / nothing. `<time>` from `formatWalkStartTime`: `3:42 PM` if today, else `Oct 6, 3:42 PM`, `earlier` if unknown.
     - Row (gap 12): Button primary sm `Resume` (`walk-in-progress-resume`), Button secondary sm `End` (`walk-in-progress-end`).
  3. Begin Walk button: row, bg `accent`, radius full, padding 16 x 32, gap 12, red glow shadow; Feather `play` 20 + text `Begin Walk` (h3, `#F9F7F4`). Pressed opacity 0.8. a11y `Begin Walk`, `testID begin-walk-button`.

### 3.2 Behavior

- **Initial centering** (once, after user loads): never asks permission. If foreground permission already granted, set blue dot on and center on last known location, else a fresh `Balanced` (100 m) fix; else center on campus coordinate (section 11); else keep the default center (`map.defaultCenter` in `church.json`) with delta `0.01`. Animate 600 ms. Also set the region state directly because programmatic moves may not fire region-change.
- **On tab focus**: re-check permission and turn the blue dot on if granted (permission is usually granted on the Walk screen).
- **Recenter tap**: requests foreground permission (this is the intended prompt moment). Denied -> show "Location Is Off" modal. Granted -> blue dot on, get current position (Balanced), set region delta 0.01, animate 1000 ms. Errors ignored.
- **Begin Walk tap**: if a walk is tracking, open the "Walk in Progress" modal; else push `/walk`.
- **Card Resume** / modal Resume: push `/walk` (after 350 ms if the modal was open).
- **Card End**: `endWalkInProgress()` (interrupted or paused walk ends at last activity; section 6.9) then push `/walk-summary`.
- **"End it and start new"**: `endWalkAndQueue(campusId)`, then push `/walk`. If queueing throws, push `/walk-summary` so the old walk can still be saved. Button shows `Saving...` and all three buttons disable meanwhile; modal cannot be dismissed while saving.
- Region change complete updates region state, which drives hex culling.

### 3.3 Campaign card

- Query `GET /api/campaigns/active?campusId=<user.campusId>`, enabled only when the user has a campus.
- Hidden unless `hasCampaign`.
- Card full width, max 400, padding 16:
  - Title: `campaign.name` or fallback `Active Campaign` (bodySm semibold, mb 8)
  - Bar: track height 8, radius 4, `#414042`; fill `accent`, width animates from 0 to `progressPct`% over 1000 ms (timing) whenever data changes.
  - Row space-between: `<coveredCount> / <targetCount> cells` (caption muted) and `<round(progressPct)>%` (caption bold `accentText`).
- No campaign is seeded; add a row to `campaigns` to show one. A campus-specific campaign is preferred over the org-wide one by the server.

### 3.4 Modals

"Walk in Progress" (backdrop closes unless saving):

- `Walk in Progress` (h2) / `Resume your walk from <time>?` (body muted)
- Buttons (gap 12): primary `Resume` (`resume-prompt-resume`); secondary `End it and start new` or `Saving...` (`resume-prompt-end-start-new`); ghost `Cancel`.

"Location Is Off":

- `Location Is Off` / `To center the map on where you are, allow location access for Prayer Walk in Settings.`
- primary `Open Settings` (`location-off-settings`) closes and opens the app's Settings page; ghost `Not now`.

### 3.5 Data

- `GET /api/users/me` (React Query key `['/api/users/me']`)
- `GET /api/coverage` (community, no params; never campus filtered)
- `GET /api/coverage?personal=true`
- `GET /api/campaigns/active?campusId=...`
- Local: walk store (`isTracking`, `startedAt`, `isPaused`, `wasInterrupted`), `prayer-walk-registration-status`.

### 3.6 States

- Loading: map shows with no hexes; no spinner.
- Error: connection card above; Begin Walk still works offline.
- Empty coverage: no polygons.
- Permission denied: no blue dot; Recenter shows Location Is Off modal.

---

## 4. Walk screen (`app/walk.tsx`)

Purpose: record an active prayer walk with live map, timer, distance, areas, group size, pause/resume, prayer prompts, end and discard.

### 4.1 Hydration gate

- Until the persisted walk store has loaded, render only an empty `#212125` view (polls every 50 ms). The map mounts after hydration and reads its initial region once.

### 4.2 Entry decision (once after hydration)

1. Walk is tracking and `wasInterrupted`:
   - Stale (last activity more than 2 h ago, `STALE_WALK_MS`) -> show "Still walking?" modal.
   - Else auto resume: ensure permission, `clearInterrupted`, `resumeWalk`, `markSegmentBreak`, show the resumed banner 5 s, start location updates.
2. Walk is tracking, not paused (screen remounted mid-walk) -> ensure permission, start updates.
3. Walk is tracking and paused by user -> stay paused until Resume.
4. Not tracking but an unsaved ended walk exists (`!isTracking && startedAt != null && routePoints.length > 0 && !walkSaved`) -> `replace('/walk-summary')`.
5. Else open Party Size sheet in `start` mode.

### 4.3 Party size sheet

- Title: `Who's walking?` (start) / `Change group size` (edit). Subtitle: `Count everyone praying with you, including yourself.` (bodySm muted, mb 32).
- Stepper (gap 32, mb 32): secondary icon buttons with full radius, Feather `minus` / `plus` 24. Disabled at 1 and 100. A11y `Decrease party size` / `Increase party size`. Value in h1 at 48/56, min width 80, centered.
- Presets (wrap, centered, gap 12, mb 32): `1, 2, 3, 4, 6`; label for 1 is `Just me`. Chip padding 16 x 10, radius full, bg `accent` when selected else `#414042`; text bodySm medium. A11y `Set size to <n>`.
- Description line (body muted, centered, mb 24): `Just me` / `Me and 1 other person` / `Me and <n-1> other people`.
- Button lg: `Start Walking` (start) / `Save` (edit), `testID party-size-confirm`.
- Every size change fires a selection haptic.
- Size is clamped to 1...100 and rounded.
- Cancel (backdrop or escape): in start mode `router.back()` (leaves Walk screen); in edit mode just close.
- Start: store the pending size, ensure permission; on success `startWalk(size)`, close sheet, then start location updates (after `startWalk` so the first fix counts). Permission must be granted before any walk state is created.
- Edit: `setPartySize(size)`, close.

### 4.4 Tracking UI (only while `isTracking`)

- Map: same Apple map style, blue dot on, no compass/my-location button. Overlays: every client cell as hex (fill `accent at 0.3 opacity`, stroke `accent at 0.6 opacity`, width 1), route polylines split at segment breaks (`accent`, width 4).
- Top bar (top = safe top + 12, left/right 16, space-between):
  - Close: secondary icon button full radius, Feather `x` 20, a11y `Close walk`, opens Discard confirm.
  - Status pill: `#2C2C31`, padding 16 x 8, radius 20, gap 8; dot 8 x 8 (`accent` walking, `#9A9AA0` paused) + caption bold `WALKING` / `PAUSED`.
  - 44 pt spacer.
- Banner slot at top = safe top + 68, left/right 16, radius 12, padding 12, priority order:
  1. GPS error (bg `accent`): Feather `alert-triangle` 16 + message (default `Failed to access GPS. Please check location settings.`) + tappable `RETRY` (bodySm bold, a11y `Retry GPS`) which restarts updates.
  2. Precise Location off (bg `accent`, `testID precise-location-banner`, live region polite): Feather `map-pin` + `Precise Location is off. Turn it on in Settings to record your route.` + `OPEN SETTINGS` (a11y `Open Settings`) opening app Settings.
  3. Weak GPS (bg `#414042`, `testID weak-gps-note`): caption muted `Weak GPS signal. Your route will fill in when it improves.`
  4. Resumed (bg `#414042`, only with no GPS error/quality note, auto hides after 5000 ms): `Walk resumed. Time while the app was closed wasn't counted.`
- Bottom panel (absolute bottom, horizontal padding 16, bottom padding safe bottom + 16, gap 16):
  - Recenter button 44 x 44 circle `#2C2C31`, `navigation` icon, right-aligned, a11y `Recenter map`.
  - Panel card: bg `#2C2C31`, radius 24, padding 24, upward shadow.
    - Stats row (space-between, mb 24), each centered: h1 value + caption muted label:
      - `Time`: active time `m:ss` (minutes not capped at 60, so `75:03`), ticks once per second only while recording.
      - `Miles`: `distanceMeters / 1609.344` with 2 decimals.
      - `Areas`: number of client cells.
    - Party pill (bg `#414042`, radius full, padding 16, space-between, mb 16, pressed 0.8, a11y `Edit party size`): describeParty text (bodySm medium) + `CHANGE` (bodySm bold `accentText`). Opens sheet in edit mode.
    - Helper caption (muted, centered, mb 16):
      - background task mode: `Your walk keeps recording when your phone is locked. Tap Pause or End Walk when you stop.`
      - foreground watcher fallback: `Keep the app open to record. Recording stops if you lock your phone or switch apps.` (Swift always has background mode; keep the string only if a fallback exists.)
    - Button secondary `Prayer Prompts` with bg `#212125`, mb 16 -> pushes the prompts modal.
    - Actions row (gap 12):
      - Pause/Resume (`testID pause-walk-button`): secondary when walking, primary when paused; Feather `pause`/`play` 20 + semibold `Pause`/`Resume`.
      - End Walk: outline with border `accent`, label color `accentText`, `testID end-walk-button`.

### 4.5 Actions

- Pause/Resume tap: medium impact haptic first.
  - Pause: `pauseWalk()` (by user), stop location updates, clear quality banner.
  - Resume: ensure permission (may show modal), `resumeWalk()`, start updates.
- End Walk -> "End Walk?" modal -> confirm: success notification haptic, `endWalk()`, stop updates, `replace('/walk-summary')`.
- Discard -> `reset()`, stop updates, `back()`.
- Recenter: animate to current fix with delta `0.005`, 1000 ms, latitude shifted so the dot sits centered in the visible strip between top bar (safe top + 56) and the panel top: `lat - ((mapH/2 - (visibleTop+visibleBottom)/2) / mapH) * delta`.
- Auto recenter: every new fix while not paused, at most once per 5000 ms. Also once when the panel and map heights are first measured.
- Initial region: recovered walk's last position, else campus coordinate, else the default center; delta `0.01`. Then, if permission already granted and no fix yet, jump (600 ms) to last known position, else to campus once the user loads.

### 4.6 Modals on the Walk screen

| Modal                                 | Title                     | Body                                                                                                                | Buttons                                                                                                                                                                                                                                                         |
| ------------------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Discard                               | `Discard Walk?`           | `This deletes everything you've tracked on this walk. This can't be undone.`                                        | outline `Discard Walk` (label `accent`), primary `Keep Walking`                                                                                                                                                                                                |
| End                                   | `End Walk?`               | `Finish this prayer walk and review your summary?`                                                                  | primary `End Walk`, secondary `Keep Walking`                                                                                                                                                                                                                    |
| Stale interrupted (no backdrop close) | `Still walking?`          | `This walk was interrupted more than two hours ago. Pick up where you left off, or end it and review your summary.` | primary `Resume walk` (waits 350 ms, then resumes as in 4.2.1), secondary `End and review` (clear interrupted, `endWalk(lastActivityAt)`, replace to summary)                                                                                                   |
| Location required                     | `Location Required`       | `We need location access to track your walk and map the areas you pray over.`                                       | if iOS can ask again: primary `Allow Location` (re-request; then start pending walk or resume a paused walk); else primary `Open Settings` (opens Settings, closes, back). Ghost `Not now` (clear pending size, close, back). Backdrop close = same as Not now. |
| Precise Location (Android only today) | `Precise Location Is Off` | `Precise Location is off. Turn it on in Settings to record your route.`                                             | primary `Open Settings` (`precise-location-settings`), ghost `Not now`; both go back if no walk is tracking                                                                                                                                                     |

Permission rules (`ensureLocationPermission`):

- Already granted -> OK (Android coarse check only).
- Else request When In Use. Denied -> if a walk is recording, auto pause it (`pauseWalk(false)`, not by user); remember `canAskAgain`; if the party sheet is open close it first, wait 350 ms, then show Location Required.
- Request throws -> show GPS error banner.
- [ ] iOS Swift: also consider `accuracyAuthorization == .reducedAccuracy`. Today iOS relies on the Precise Location banner (5 fixes at 500 m or worse). Keep the banner; optionally add `requestTemporaryFullAccuracyAuthorization` (needs `NSLocationTemporaryUsageDescriptionDictionary`; only add with an approved string).

### 4.7 App lifecycle while on the Walk screen

- App to background: flush outbox (no reset), force-write walk storage.
- App to active while recording: if updates are not running in background-task mode (watcher fallback or updates died), mark a segment break (never bridge a gap) and restart updates.
- Leaving the screen does not stop recording; only an idle walk stops updates.

---

## 5. Walk recording engine (exact rules)

Sources: `lib/location/walk-location-task.ts`, `lib/location/apply-locations.ts`, `lib/location/gps-quality.ts`, `lib/state/walk-store.ts`, `lib/geo.ts`.

### 5.1 Location manager settings (iOS, as expo-location applies them)

- [ ] `desiredAccuracy = kCLLocationAccuracyBestForNavigation`
- [ ] `distanceFilter = 5` m
- [ ] `timeInterval 1000` ms is passed but iOS ignores it (Android only)
- [ ] `activityType = .fitness`
- [ ] `pausesLocationUpdatesAutomatically = false`
- [ ] `showsBackgroundLocationIndicator = true` (blue pill)
- [ ] `allowsBackgroundLocationUpdates = true`
- [ ] `startUpdatingLocation()`. Expo ALSO calls `startMonitoringSignificantLocationChanges()` for the task, which lets iOS relaunch the app in the background after a system termination. Decision for Swift: dropping it is fine because a relaunched app recovers the walk as interrupted anyway (5.6); keeping it would allow auto continuation (new behavior, needs approval).
- [ ] When In Use authorization only. Never request Always.
- [ ] No deferred batching: in foreground every delivery is forwarded; in background expo forwards immediately too (deferred distance and interval are 0).
- Task name today: `prayer-walk-location-updates` (not needed in Swift).
- Home map and walk-screen pre-centering use `Balanced` = `kCLLocationAccuracyHundredMeters` one-shot fixes and last known location.

### 5.2 Updates lifecycle

- Start only after the walk is started or resumed (so the first fix is not older than `lastResumeAt`).
- Every start resets the GPS quality tracker and last status.
- Stop on any transition from recording (`isTracking && !isPaused`) to not recording: pause, end, discard, reset, account deletion. A store subscription enforces this regardless of screen.
- App launch cleanup: after hydration, if no walk is actively recording, stop all location updates (iOS keeps a registered task across launches).
- Start/stop race protection: a generation counter; a slow start that loses to a stop tears itself down.
- Fallback mode `watch` (foreground only) exists for Expo Go/web; Swift does not need it but the helper copy exists (4.4).

### 5.3 Batch handling

- Sort each delivery oldest first; drop entries with non-finite lat/lng/timestamp.
- Wait for store hydration before applying a delivery.
- Feed each to `addPoint(lat, lng, horizontalAccuracy, timestampMs)`.
- iOS error `kCLErrorLocationUnknown` (code 0) is transient: ignore. Any other error -> status `Failed to access GPS. Please check location settings.`

### 5.4 GPS quality tracker

- Fix acceptable when accuracy is null, non-finite, or `<= 35` m.
- Accepted fix: streaks reset, quality `good`, status ok (clears banners).
- Rejected fix: `rejectedCount++`, `rejectedStreak++`; if accuracy `>= 500` m `approximateStreak++` else reset it.
- `approximateStreak >= 5` -> `approximate` (Precise Location banner). Else `rejectedStreak >= 3` -> `weak` (weak GPS note).
- Status is emitted only when it changes. New subscribers get the latest status immediately.

### 5.5 `addPoint` filter (route smoothing)

Constants: `MAX_ACCURACY_METERS = 35`, `MIN_MOVEMENT_METERS = 8`, `MAX_WALK_SPEED_MPS = 4`, `JUMP_MIN_METERS = 25`, `STALE_FIX_MS = 10_000`, `SPARSE_FIX_MAX_GAP_MS = 60_000`. Distance = haversine with Earth radius 6,371,000 m.

1. Ignore unless tracking and not paused.
2. Drop if accuracy > 35 m.
3. `ts = timestamp ?? now`. Drop if `ts < (lastResumeAt ?? startedAt)` (cached fix from before the walk or resume).
4. Drop if `now - ts > 10 s` (stale delivery).
5. Drop if `ts` earlier than the last route point's timestamp (out of order).
6. First point: append, add its cell, set current position and `lastFixAt`.
7. If a jump anchor is held:
   - new fix within 25 m of the anchor: confirmed relocation. Append anchor and new fix, add a segment break at the anchor's index, add both cells, credit `dToAnchor` only if `>= 8` m (no distance across the gap), clear anchor.
   - else new fix within 25 m of the last route point: anchor was spurious; drop anchor and re-run `addPoint` on this fix.
   - else: new fix replaces the anchor; blue dot moves; nothing recorded.
8. Stationary: if `d < max(8, last.accuracy, new.accuracy)`, update blue dot and `lastFixAt` only.
9. Speed = `d / dt` when dt > 0. Believable if unknown or `<= 4 m/s`.
10. If `d >= 25`: accept as sparse walking only if `0 < dt <= 60 s` and believable; otherwise hold as jump anchor (blue dot moves, nothing recorded).
11. Else if not believable: drop.
12. Accept: append point `{lat, lng, timestamp, accuracy}`, add cell if new, `distanceMeters += d`, update position and `lastFixAt`.

Cells: `latLngToH3(lat, lng)` from `@workspace/hexgrid` (section 9.1). Client cells are unique, in first-seen order.

### 5.6 Distance and duration math

- Distance: sum of accepted haversine steps (meters). Display miles = meters / 1609.344. Payload `distanceMiles` rounded to 4 decimals.
- Active time: `activeMsBase` (closed run intervals) + `now - lastResumeAt` while recording. Pause folds the open interval into `activeMsBase`. End folds it too.
- `startedAt` = `Date.now()` at `startWalk`. `endedAt` = End time, clamped to `[startedAt, now]`. Stale or interrupted walks ended from the Map card or the stale modal end at `lastWalkActivityAt` = max(startedAt, last route point timestamp).
- Payload `endedAt` (`resolveEndedAt`): recorded `endedAt` ?? last activity ?? now, clamped so it is never before `startedAt` or after now.
- Server durations (history cards, profile minutes) use `endedAt - startedAt` wall clock, NOT active time (see 15).

### 5.7 Pause, resume, segment breaks

- `pauseWalk(byUser = true)`: sets paused, `pausedByUser`, folds time, `lastResumeAt = null`, adds segment break at current point count, clears jump anchor.
- `resumeWalk()`: clears pause and `pausedByUser`, `lastResumeAt = now`, adds segment break, clears anchor.
- `markSegmentBreak()`: adds a break at the current point count (no duplicate at the same index, never at 0).
- Polylines split at break indexes; a gap is never drawn as a straight line.

### 5.8 Crash and force-quit recovery

On every store load (`repairRehydratedState`):

- Fill missing fields from older builds: `endedAt`, `walkId`, `lastResumeAt`, `lastFixAt` -> null; `walkSaved`, `pausedByUser` -> false; non-string `reflectionDraft` -> ''; non-arrays -> [].
- Outbox: drop items without `id` or `payload`; non-finite `nextAttemptAt` -> `NEVER_RETRY_AT` if permanent failure else 0.
- If `isTracking`:
  - paused by user: stays paused, not interrupted.
  - else: credit active time up to `max(lastResumeAt, lastFixAt, last point ts)`, then set paused, `pausedByUser = false`, `lastResumeAt = null`, `wasInterrupted = true`.
- If not tracking: `isPaused = false`, `lastResumeAt = null`, `pausedByUser = false`.
- Unreadable storage never blocks: start with no walk, keep intact outbox items, mark hydrated.
- Interrupted walk surfaces: Map card text "Recording stopped when the app closed.", Begin Walk prompt, Walk screen auto resume (or stale modal past 2 h) with the resumed banner.
- An ended but unqueued walk (app killed on Summary) routes Walk screen to Summary.

### 5.9 Minimum walk rules

- A walk with zero route points cannot be saved (`selectCanSaveWalk`); Summary only offers Discard.
- "End it and start new" drops a zero-point walk without queueing.
- Party size 1...100. Reflection max 5000 chars.
- Route payload: max 5000 points (decimate by `ceil(n/5000)` keeping the last point), then halve until `routeJson.length <= 1,000,000`. `h3Cells` sliced to 5000 (server ignores it).
- Server limits: `distanceMiles` 0...50, distance over 2x route length rejected (400), 30 walks per device per 24 h (429, message `Daily limit of 30 walks reached. It will upload later.`).

---

## 6. Walk store state and storage

### 6.1 Persisted walk state (`prayer-walk-store`)

```
{
  "state": {
    "isTracking": bool, "isPaused": bool,
    "routePoints": [{ "lat": number, "lng": number, "timestamp"?: epochMs, "accuracy"?: meters }],
    "segmentBreaks": [int],          // indexes into routePoints where a segment starts
    "h3Cells": ["h2_<q>_<r>"],
    "distanceMeters": number, "partySize": int,
    "startedAt": epochMs|null, "endedAt": epochMs|null,
    "walkId": string|null,           // clientWalkId, base36 time + random
    "walkSaved": bool,               // ended walk queued in outbox
    "activeMsBase": number, "lastResumeAt": epochMs|null,
    "pausedByUser": bool, "lastFixAt": epochMs|null,
    "reflectionDraft": string
  },
  "version": 1
}
```

Not persisted: `currentLat`, `currentLng`, `wasInterrupted` (derived on load), `jumpAnchor`.

### 6.2 Outbox (`prayer-walk-outbox`)

```
{ "state": { "outbox": [OutboxItem] }, "version": 1 }

OutboxItem = {
  "id": clientWalkId,
  "payload": WalkPayload,
  "attempts": int,
  "nextAttemptAt": epochMs,          // 0 = due now; 9007199254740991 (Number.MAX_SAFE_INTEGER) = never
  "lastError"?: string,
  "isPermanentFailure"?: bool,
  "lastStatus"?: int                 // 0 = no HTTP response
}

WalkPayload = {
  "clientWalkId": string, "routeJson": string (JSON array of route points),
  "h3Cells": [string], "distanceMiles": number, "partySize": int,
  "campusId": string|null, "neighborhood": null, "reflection": string|null,
  "startedAt": ISO8601, "endedAt": ISO8601
}
```

- The outbox has its own key. For older stored data, `outbox` inside `prayer-walk-store` is still read: on read the outbox key wins; else use the walk key's array.
- Write order: outbox first (only when the array changed), then walk state.
- `version` = 1. Migration: version <= 1 passes through; unknown newer version keeps only the outbox (downgrade never loses queued walks).

### 6.3 Persistence throttle

- Writes throttled to one per `4000` ms; only the newest state is kept and serialized when a write commits.
- `flush()` forces an immediate write and waits; used before any upload, on Save, on enqueue, on outbox changes, on app background.
- A failed write stays queued; Save surfaces the failure.
- `discardPending()` and storage removal on account deletion.
- [ ] Swift: equivalent durable store (file or SwiftData) with the same throttle and explicit flush points. A save must be on disk before any network call.

### 6.4 All local keys

| Store                                | Key                                     | Value                                                         |
| ------------------------------------ | --------------------------------------- | ------------------------------------------------------------- |
| AsyncStorage / Swift file store      | `prayer-walk-store`                     | 6.1                                                           |
| AsyncStorage / Swift file store      | `prayer-walk-outbox`                    | 6.2                                                           |
| AsyncStorage / UserDefaults          | `prayer-walk-registration-status`       | plain string `registered` or `skipped` (absent = never shown) |
| AsyncStorage / UserDefaults          | `prayer-walk-age-gate-blocked`          | set when the device is under the minimum profile age          |
| AsyncStorage / UserDefaults          | `prayer-walk-story-guidelines-accepted` | accepted story guidelines version                             |
| AsyncStorage / UserDefaults fallback | `prayer-walk-device-id`                 | plain id string, only when the Keychain write fails           |
| Keychain (expo-secure-store shape)   | key `prayer-walk-device-id`             | device id string                                              |

React Query cache is memory only. Map layer toggles, tab choice, theme filters are not persisted.

### 6.5 Replacing one app with the other

The two apps use the same key names. If you ship the Swift app as an update to an Expo app with the same bundle id and Team ID, the Keychain device id carries over (6.6), so the walker keeps their account. Walks still queued in the Expo app's AsyncStorage are not imported by the Swift app; ask testers to let the outbox empty before upgrading, or add an importer (AsyncStorage on iOS keeps small values in `Library/Application Support/<bundle id>/RCTAsyncLocalStorage_V1/manifest.json` and larger ones in files named `md5(key)`).

### 6.6 Device id (Keychain)

expo-secure-store 15.0.8. The Expo app calls it with `keychainAccessible: AFTER_FIRST_UNLOCK`, no `keychainService`, no `requireAuthentication`, no `accessGroup`. The Swift app writes the same item shape:

- `kSecClass` = `kSecClassGenericPassword`
- `kSecAttrService` = `"app:no-auth"` (default service `"app"` + `":no-auth"`)
- `kSecAttrAccount` = `Data("prayer-walk-device-id".utf8)` (Data, not String)
- `kSecAttrGeneric` = `Data("prayer-walk-device-id".utf8)`
- `kSecAttrAccessible` = `kSecAttrAccessibleAfterFirstUnlock`
- `kSecValueData` = UTF-8 id string
- Access group: app default (Team ID prefix + bundle id).

Read order the module uses (match it): service `app:no-auth`, then `app:auth`, then legacy `app` (no suffix), each with account and generic set to the key as Data, `kSecMatchLimitOne`, return data.

Device id rules (`lib/device-id.ts`):

- [ ] Format for new ids: `dev_` + UUID v4 (CSPRNG). Server accepts `^[A-Za-z0-9_-]{8,128}$`. Older Math.random ids must still be accepted.
- [ ] Load order: Keychain; else the plain fallback copy (copy it into Keychain, delete the plain copy only after the Keychain write succeeds); else mint new.
- [ ] Cache in memory; concurrent first requests share one lookup so two ids are never minted.
- [ ] If Keychain write fails, fall back to plain storage; never block the app.
- [ ] Without THIS_DEVICE_ONLY the id moves to a new iPhone via encrypted backup; keep that.
- [ ] `clearDeviceId()` on account deletion deletes the Keychain item and the plain fallback copy.
- [ ] Sent as `Authorization: Bearer <deviceId>` on every request.

---

## 7. Upload outbox (`walk-store.ts`, `outbox-scheduler.ts`, `walk-actions.ts`, `_layout.tsx`)

### 7.1 Enqueue

- `buildPayload` uses the stable `walkId` as `clientWalkId` (server idempotent on userId + clientWalkId; resaving returns the existing walk).
- `enqueueWalk` adds `{id, payload, attempts: 0, nextAttemptAt: 0}` unless the id already exists, sets `walkSaved`, then awaits a durable flush before returning.

### 7.2 Flush

- One flush at a time; concurrent callers join the in-flight one.
- `resetBackoff` option: items not permanently failed with `lastStatus == 0` and a future `nextAttemptAt` become due now (applied even when joining).
- Suspended (account deletion) -> no uploads.
- Before network: durable flush. Each item attempted at most once per flush; loop picks up items that became due during the flush. `onlyIds` limits to given ids.
- Success: remove item, `uploaded++`.
- Failure status (from `error.status`, 0 when no response):
  - `400, 413, 422`: permanent. `isPermanentFailure = true`, `nextAttemptAt = NEVER`, keep `lastError` (`err.message` or `The server couldn't save this walk.`).
  - transient (`0`, `408`, `429`, `>= 500`): backoff `min(30_000 * 2^(attempts-1), 1_800_000)` ms: 30 s, 60 s, 2 m, 4 m, 8 m, 16 m, then 30 m cap.
  - other 4xx (401, 403, 404, ...): retry quietly at the 30 min maximum.
- After loop: durable flush, return `{uploaded, queued, failed}`.

### 7.3 Triggers

- [ ] App start: one flush once the store has hydrated.
- [ ] Timer to the earliest `nextAttemptAt` of non-permanent items, clamped to 1 s minimum and 30 min maximum; rescheduled whenever the outbox changes.
- [ ] App becomes active: stop the timer, flush with `resetBackoff`, restart the scheduler.
- [ ] App goes to background: stop the timer. (Walk screen also flushes the outbox and storage on background.)
- [ ] Network becomes connected and internet reachable: flush with `resetBackoff`.
- [ ] Any flush with `uploaded > 0` invalidates: my walks, walk stats, coverage (both layers), coverage stats, community feed, active campaign.
- [ ] Swift: NWPathMonitor for network, scenePhase for foreground. Optional improvement: BGTaskScheduler or background URLSession (new behavior, needs approval; current app does not upload while closed).

### 7.4 Save-time upload

- `uploadQueuedWalk(id, {retry})` uploads only this walk (retry first clears its failure), waits at most `25_000` ms, then returns `uploaded` (gone from outbox), `failed` (permanent), or `queued`. The upload keeps going in the background.

### 7.5 Other outbox operations

- `retryOutbox(ids?)`: clears permanent flags (all permanent items, plus given ids), `nextAttemptAt = 0`, clears `lastError`, flush (only those ids if given).
- `updateOutboxReflection(id, text)`: replace reflection on a queued payload (Retry Save sends what the box says now).
- `deferOutboxItem(id)`: clear permanent flag, `nextAttemptAt = now + 30 min` ("Keep on device and retry later").
- `removeOutboxItem(id)`: drop it.

### 7.6 Network layer (`@workspace/api-client-react/src/custom-fetch.ts`)

- [ ] Timeout 25 s per request, including body read. Timeout or transport failure -> NetworkError with status 0 (message `Request timed out after 25s` or the transport message, else `Network request failed`).
- [ ] HTTP cache disabled (`cache: no-store`); server sends `public, max-age=60` on community reads.
- [ ] JSON body sets `content-type: application/json`.
- [ ] Error message format: `HTTP <status> <statusText>` + `: <detail or message or title>`; when both title and detail: title, a spaced U+2014 dash, then detail. Text bodies truncated to 300 chars.
- [ ] React Query defaults: 1 retry for queries; refetch on app foreground (focus) for mounted queries; refetch on mount; no polling interval.

---

## 8. Prayer prompts, passages, read-aloud recordings

### 8.1 Walk prompts modal (`app/walk-prompts.tsx`)

Purpose: swipeable guided prayer cards during a walk.

- Background: vertical gradient `#1A1520`, `#110E18`, `#0A080E`.
- Header (top = safe top + 8, horizontal 16, mb 16, space-between):
  - Ghost icon `x` 24 gold, a11y `Close` -> back.
  - Counter caption gold, letter spacing 2: `<index+1> OF <count>`.
  - Ghost icon `volume-2` / `square` 24 gold, `testID speak-button-main`, a11y `Read prompt` / `Stop reading`. Shown only when a recording exists for the current prompt; otherwise a same-size empty spacer keeps the counter centered.
- Theme filter (horizontal list, padding 24, gap 8, mb 24): first pill `All`, then the 8 themes from `PROMPT_THEMES` in order: `Neighbors`, `Families`, `Schools`, `Healing`, `Peace`, `Provision`, `The Church`, `The City`. Multi-select: tapping toggles a theme; `All` clears. Active pill bg gold `#C9A87C` with gold border; inactive transparent with border `rgba(201,168,124,0.3)`. Text uses Pill colors (active `#F9F7F4`).
- No themes selected = all prompts. Changing the filter resets to card 0 (no animation) and stops playback.
- Card pager: horizontal, paging, one card per screen width (`Dimensions` width at launch), snap, fast deceleration. Card padding 32 horizontal, content centered vertically with 80 pt bottom room:
  - Theme chip: 1 pt gold border, radius 20, padding 12 x 6, mb 24, caption gold uppercase, spacing 2.
  - Title: 36/44 Inter 700 `#F9F7F4`, mb 24.
  - Body: 18/28 `rgba(249,247,244,0.8)`, mb 40.
  - Scripture block (pinned to bottom of card): hairline gold 0.3, quote in curly-free straight quotes `"<scripture>"` 16/26 italic gold, vertical margin 16; ref uppercase caption `rgba(201,168,124,0.8)` spacing 1; hairline.
- Footer (absolute bottom 40 on iOS, left/right 32): ghost icon `chevron-left` 32 gold (`prompts-prev`, a11y `Previous prompt`), `chevron-right` (`prompts-next`, a11y `Next prompt`); disabled with opacity 0.3 at ends. Animated scroll to index.
- Swipe end changes index and stops playback.
- Playback: the bundled recording `prompt-<id>.m4a` (section 8.4).
- Playback stops on close (unmount), filter change, page change, and toggle.

### 8.2 Prompt content

Prompts come from `content/prompts.json` (copied into the Expo app and into `PrayerWalk/Resources/Data/prompts.json` by `pnpm run church:apply`). Copy `body` and `scripture` verbatim. The table below is the starter set.

| id          | theme      | title                        | scriptureRef       |
| ----------- | ---------- | ---------------------------- | ------------------ |
| neighbors-1 | Neighbors  | The homes you pass           | John 1:5           |
| neighbors-2 | Neighbors  | Unseen loneliness            | Psalm 68:6         |
| families-1  | Families   | Marriages under strain       | 1 Corinthians 13:7 |
| families-2  | Families   | Children growing up here     | Matthew 19:14      |
| schools-1   | Schools    | Teachers and staff           | Galatians 6:9      |
| schools-2   | Schools    | Students under pressure      | Matthew 11:28      |
| healing-1   | Healing    | The sick and the waiting     | Psalm 147:3        |
| healing-2   | Healing    | Addiction and freedom        | Galatians 5:1      |
| peace-1     | Peace      | Safety on these streets      | Psalm 4:8          |
| peace-2     | Peace      | Conflicts near the surface   | Matthew 5:9        |
| provision-1 | Provision  | Quiet financial fear         | Philippians 4:19   |
| church-1    | The Church | A church for this street     | John 13:35         |
| church-2    | The Church | Workers for the harvest      | Matthew 9:38       |
| city-1      | The City   | Seek the welfare of the city | Jeremiah 29:7      |
| city-2      | The City   | The forgotten places         | Romans 10:15       |

### 8.3 Passages tab (`app/(tabs)/prompts.tsx`, tab label "Prompts")

Purpose: offline Bible passage reader, with read-aloud where a recording is bundled.

List view:

- Title `Passages` (h2), top padding safe top + 16, horizontal 24, bottom 16.
- Horizontal theme pills (single select, padding 24, gap 8, mb 16): `All` then unique themes in first-seen order: `Comfort`, `Mission`, `The City`, `Revival`, `Healing`, `Peace`, `Justice`, `Unity`, `Love`, `Prayer`. Standard Pill colors.
- Cards (secondary Button, padding 20, row, gap 12 between cards, bottom padding 120): caption `accentText` uppercase theme (spacing 1, mb 4), h3 title (mb 4), bodySm muted ref; chevron-right 20 muted.

Reader view (same tab, replaces list):

- Header: ghost icon back `arrow-left` 24 (a11y `Back`), centered h3 `<ref> <scripture.abbreviation>`, 44 spacer; hairline bottom border `#414042`; top padding safe top + 8.
- Content padding 24, bottom 120: h2 title (flex) + secondary round icon button `volume-2` / `square` 20 (a11y `Read aloud` / `Stop reading`, only when `passage-<id>.m4a` is bundled), mb 24.
- Passage text 18/28; collapse runs of blank lines to one blank line.
- Footer caption muted, mt 32: `scripture.notice` from `church.json`, plus a link to `scripture.url` when set.
- Back stops playback and returns to the list.
- Playback: the bundled recording `passage-<id>.m4a`.

Passage list (`lib/prompts.ts` `BIBLE_PASSAGES`, keyed to the passage text from `content/passage-text.json`; Swift: `Resources/Data/passages.json` and `passage-text.json`):

| id     | theme    | title                            | ref               |
| ------ | -------- | -------------------------------- | ----------------- |
| ps23   | Comfort  | The Lord is my shepherd          | Psalm 23          |
| ps121  | Comfort  | I lift up my eyes                | Psalm 121         |
| ps46   | Comfort  | A very present help              | Psalm 46:1-11     |
| mt5    | Mission  | A city on a hill                 | Matthew 5:14-16   |
| jer29  | The City | Seek the welfare of the city     | Jeremiah 29:4-7   |
| 2ch7   | Revival  | If my people pray                | 2 Chronicles 7:14 |
| ps127  | The City | Unless the Lord builds the house | Psalm 127:1       |
| is61   | Healing  | Beauty for ashes                 | Isaiah 61:1-4     |
| mt9    | Mission  | The harvest is plentiful         | Matthew 9:35-38   |
| lk10   | Mission  | Sent two by two                  | Luke 10:1-9       |
| php4   | Peace    | Do not be anxious                | Philippians 4:6-7 |
| mic6   | Justice  | Do justice, love kindness        | Micah 6:8         |
| jn17   | Unity    | That they may be one             | John 17:20-23     |
| acts17 | The City | He is not far from us            | Acts 17:24-28     |
| rom12  | Love     | Let love be genuine              | Romans 12:9-21    |
| col4   | Prayer   | Continue steadfastly in prayer   | Colossians 4:2-6  |
| ps122  | Peace    | Pray for peace                   | Psalm 122:6-9     |

- Data source: bundled text in the translation named by `scripture.translation` in `church.json`. Use a translation you have the right to ship (the starter uses a public-domain one). No runtime network call. Works fully offline.
- Passages are chosen by the member (list + theme filter). No daily or random selection.

### 8.4 Read-aloud recordings

- There is no text to speech. A listen button appears only for a prompt or passage that has a bundled recording, so there is never a dead button.
- File names: `prompt-<id>.m4a` and `passage-<id>.m4a`. Expo: see `lib/recordings.ts`. Swift: drop files into `PrayerWalk/Resources/Audio/` and rerun `xcodegen generate` (see the README there). Use only recordings you have the rights to, in the same translation the app shows.
- Swift audio session: `.playback`, mode `.spokenAudio`, option `.duckOthers`; deactivated when playback ends (DECISIONS 13).
- Playing state resets on finish, stop, or error.
- [ ] Stop-on-tab-switch: the Passages tab stops playback whenever the tab loses focus (tabs stay mounted), and on Back. Prompts modal stops on dismiss.

---

## 9. Map rendering

### 9.1 Hex grid (`@workspace/hexgrid`, `lib/hexgrid/src/index.ts`; must match the server exactly)

- Flat-top hexagons, axial (q, r), projected with spherical Web Mercator radius `6378137`, latitude clamped to +/-85.05112878.
- Edge `175` m calibrated at the configured reference latitude (`map.referenceLatitude` in `church.json`): `EDGE_MERC = 175 / cos(referenceLatitude)`. Changing it renumbers every cell, so set it once before launch.
- Cell from point: `qf = (2/3 * x) / EDGE`, `rf = (-1/3 * x + sqrt(3)/3 * y) / EDGE`, cube rounding, id `h2_<q>_<r>` (regex `^h2_(-?\d+)_(-?\d+)$`).
- Center: `x = EDGE * 1.5 * q`, `y = EDGE * sqrt(3) * (r + q/2)`, unproject.
- Corners: for i in 0...5, angle `60 * i` degrees, `center + EDGE * (cos, sin)`, unproject.
- [ ] Port with unit tests against `lib/__tests__/h3.test.ts` fixtures. Never use the real H3 library.

### 9.2 Home map layers

- Order: community layer drawn first, personal layer on top. No strokes (`strokeWidth 0`).
- Culling per layer: keep cells whose center lies within region center +/- `0.75 * delta` (viewport grown by half on each side). Recomputed when the region settles.
- Intensity: `maxCount` = max walkCount among visible cells (at least 1); `alpha = clamp(log10(walkCount + 1) / log10(maxCount + 1), 0.1, 0.8)`.
- Sort by walkCount descending, draw at most 300 polygons per layer.
- Community color `rgba(50,120,200,alpha)`; personal `rgba(180,50,35,alpha)`.
- Default region `map.defaultCenter` from `church.json`, delta `0.01`; campus fallback (section 11); last known location first if allowed.
- Recenter: delta `0.01`, 1000 ms.
- [ ] SwiftUI MapKit: `MapPolygon` with `.mapStyle(.standard(emphasis: .muted))`, dark scheme, `UserAnnotation` only when authorized.

### 9.3 Walk and summary maps

- Live walk: all client cells (no cull, no cap), fill `accent at 0.3 opacity`, stroke `accent at 0.6 opacity` width 1; route polylines `accent` width 4; follow delta `0.005`.
- Summary: same overlays, static (scroll, zoom, pitch disabled), 250 pt tall; initial region frames the route (center of bounds, span x 1.5 with 25% padding each side (`lib/map-region.ts` REGION_PADDING), minimum delta `0.004`) or campus or the default center; on map ready fit route bounds with 40 pt padding, no animation.

### 9.4 Refresh cadence

- Server: community coverage, coverage stats, active campaign and community feed are snapshots that expire on fixed 10-minute wall-clock boundaries (:00, :10, :20...); saving a walk never clears them (privacy). Personal coverage is `private, no-store`, always fresh.
- Client: refetch on screen mount, on app foreground, after a successful upload (invalidation), and on pull-to-refresh (Walks). No timer polling.

---

## 10. Walk summary (`app/walk-summary.tsx`)

Purpose: review the ended walk, add a private reflection, save (or queue) or discard.

### 10.1 Layout

- Map 250 pt (9.3).
- Scroll content padding 24, bottom 120, keyboard aware (reflection box kept 32 pt above keyboard):
  - `Walk Complete` (h1, mb 24)
  - Three stat cards (row gap 12, mb 16, centered, padding 16): miles `0.00` / `Miles`; active time `Xm` or `Hh Mm` / `Duration`; client cells / `Areas`.
  - Group card (centered, mb 32), body medium: `You walked this one on your own` (1) or `You walked with <n-1> other person` (2) / `... other people` (3+).
  - `Reflection (Optional)` (h3, mb 8); `Private notes from your walk. Not visible to the community.` (bodySm muted, mb 16); multiline input min height 120, radius 16, padding 16, 16 pt Inter 400, bg `#2C2C31`, border `#414042`, placeholder `What did you pray for? Who did you meet?`, max length 5000, a11y label `Reflection, optional`, hint = the privacy line. Text saved as `reflectionDraft` on every change (survives app kill).
  - Notices (bg `#414042`, padding 16, radius 12, centered, bodySm muted):
    - offline (NetInfo not connected or not reachable): `Offline. Saving will queue this walk on your device.`
    - saved: `Walk saved to your history.`
    - queued: `Walk saved on this device. We'll upload it automatically when you're online.`
    - no points and idle: `No GPS points were recorded on this walk, so there is nothing to save. Please discard it.`
  - Error text (bodySm, color `accent`, mt 12): the save error.
- Footer (absolute bottom, bg `#212125`, top border `#414042`, padding 24, bottom safe + 16):
  - Row gap 12: ghost `Discard` (label `accent`, flex 1) when idle or failed and saveable; primary flex 2 button:
    - no points and idle: `Discard Walk` (`discard-empty-walk-button`) opens discard confirm.
    - else (`save-walk-button`): `Saving...` / `Done` (saved or queued) / `Retry Save` (failed) / `Save Walk`.
  - Under row when failed, retry-later allowed, not saving: ghost `Keep on device and retry later` (mt 8).
- Discard confirm modal: `Discard Walk?` / `This deletes your walk permanently. It won't be saved to your history or the community map.` / outline `Discard` (label `accent`), primary `Cancel`.
- Swipe back disabled.

### 10.2 Save logic

1. If no points: open discard confirm.
2. Reflection = trimmed draft or null.
3. First attempt: build payload with `campusId = user.campusId`, remember `clientWalkId`, `enqueueWalk` (durable). Retry: update queued reflection.
4. Durable flush, then `uploadQueuedWalk(id, retry)` (25 s cap).
5. Item permanent failure -> state failed, error = `lastError` or `We couldn't upload this walk. It's still saved on this device.`; offer Keep-for-later unless the status is 400/413/422.
6. Item gone -> invalidate queries, state saved. Item still queued -> state queued.
7. Any thrown error (storage) -> failed, `We couldn't secure this walk on your device. Please keep this screen open and try again.`

- Done: `reset()` walk store, dismiss to tabs.
- Discard: remove the queued item if one exists, reset, dismiss to tabs.
- Keep for later: `deferOutboxItem` (on error show the "couldn't secure" message), then Done.

---

## 11. Campuses

- Source: `GET /api/campuses` (server, sorted by name, excludes the sentinel `unassigned`). The list comes from `campuses` in `church.json`; the production seed (`artifacts/api-server/scripts/seed.ts`) writes it.
- Coordinates for the map fallback also come from `church.json`: each campus may have `latitude` and `longitude`. Campuses without them (for example `online`) and unknown ids return none, and the map falls back to `map.defaultCenter`.
- Expo: `constants/campuses.ts`. Swift: `Models/CampusCoordinates.swift`. Both read the generated church config, so they always match.

---

## 12. Walks tab (`app/(tabs)/walks.tsx`)

Purpose: community feed with community totals, the member's own history, and the offline outbox status.

- Title `Walks` (h1), top padding safe + 16, horizontal 24, gap 16.
- Segmented control (bg `#414042`, padding 4, radius 16, role tablist): sm Buttons `All Walks` (default selected) and `My Walks`; selected is primary, unselected ghost at opacity 0.7.
- Outbox row (section 12.2) under the control.
- List (padding 24, bottom 120, gap 12), pull to refresh (spinner only for user-started refresh):
  - Community tab header: Community Stats card (hidden until loaded), `testID community-stats-card`, padding 20, mb 4: Feather `globe` 16 `accent` + `Community Stats` (bodySm semibold), then three stats (h2 + caption muted): `totalWalks` / `Walks`, `totalWalkers` / `People`, distance / `Walked`.
  - Walk card (padding 20):
    - Header: relative date (bodySm muted medium): `Today`, `Yesterday`, or `Oct 6, 2026` (locale short month, day, year). Party badge if size > 1: bg `#414042`, radius 12, padding 8 x 4, Feather `users` 12 + size.
    - Stats row: distance `/ Distance`; duration `/ Duration` (omitted if either time is date-only or negative); cell count `/ Areas` (omitted if missing; community feed no longer sends it).
    - Community only: `<campusName> Campus` caption muted, mt 12.
  - Distance format: under 0.1 mi -> `<round(mi*5280)> ft`; else `<mi with 2 decimals> mi`.
  - Duration format: `<m>m` under an hour else `<h>h <m>m`.
  - Date parsing: date-only strings are local midnight; community `startedAt` is the calendar date in the church's time zone (`church.timeZone`) at 12:00 UTC and `endedAt` adds duration rounded to 5 min.
- Paging: 20 per page, infinite query per tab, next page while `page < totalPages`, dedupe by id (keep first).
- Footer: if error with items: `We couldn't load more walks.` + secondary `Try Again` (refetches next page only if Load More failed, else full refetch); else if more pages: secondary `Load More` / `Loading...` (disabled while loading, mt 16).
- Empty states: loading -> large spinner `accent` (mt 40); error -> `We couldn't load walks right now.` + `Try Again`; empty -> `No community walks yet.` / `No saved walks yet.` (padding top 60).
- Data: `GET /api/walks/community?page&limit`, `GET /api/walks?page&limit`, `GET /api/coverage/stats`. My Walks query key must share the `/api/walks` prefix so post-save invalidation refreshes it.

### 12.2 Outbox row

- Hidden when the outbox is empty (and no discard modal open).
- Waiting items (not permanent): one row, bg `#2C2C31`, radius 12, padding 12 x 16, Feather `upload-cloud` 16 muted + `<n> walk(s) saved on this phone, waiting to upload. We'll keep trying.`; VoiceOver: `<n> walk(s) saved on this phone, waiting to upload. It uploads/They upload automatically; nothing is lost.` (live region polite, `testID outbox-row`).
- Each permanently failed item (`testID outbox-failed-row`): Feather `alert-circle` 16 `accentText` + `<label> couldn't upload. It's still saved on this phone.` where label = `Walk from today` / `Walk from yesterday` / `Walk from Oct 6, 2026` / `Walk`. Buttons: secondary sm `Retry` / `Retrying...` (`outbox-retry`), ghost sm `Discard` label `accent` (`outbox-discard`). Both disabled while any retry runs.
- Retry: `retryOutbox([id])`; if uploaded invalidate queries; if still failing show `That walk still couldn't upload. You can try again later or discard it.`; thrown -> `We couldn't retry right now. Please try again.`
- Discard confirm: `Discard Walk?` / `This deletes the walk from this phone. It won't be saved to your history or the community map. This can't be undone.` / outline `Discard Walk` (label `accent`, `outbox-discard-confirm`), primary `Keep It`. Failure: `We couldn't discard that walk. Please try again.`
- Row errors: caption `accentText`, live region polite.

---

## 13. Profile tab (`app/(tabs)/profile.tsx`)

- Title `Profile` (h1). Scroll content padding 24, bottom safe + 120.
- Header row (mb 40): h2 `user.name` or `Anonymous Walker`; bodySm muted campus name or `No campus selected`; secondary icon button `edit-2` 18, a11y `Edit profile`.
- `All-Time Impact` (h3, mb 16). Grid, two per row (width 48%, gap 12), stat cards: h2 `accentText` value + caption muted label, a11y `<label>: <value>`. Values or `-` while loading:
  - `Walks` = totalWalks; `Miles` = totalMiles 1 decimal; `Minutes` = totalMinutes; `Areas` = totalCells; `Streak` = currentStreak.
  - `GET /api/walks/stats?tzOffsetMinutes=<-getTimezoneOffset()>` (minutes east of UTC, so US Eastern is -240 or -300).
- `Settings` (h3, mt 24). Card (padding 0):
  - Row `Campus` (Feather `map-pin` 20 muted, body medium) with value (bodySm muted, or `None`) + chevron; a11y `Campus, <name or None>`, hint `Opens the campus list`. Opens campus sheet.
  - Divider 1 pt `#414042`, inset 52.
  - Row `Privacy & Legal` (Feather `shield`) + chevron; a11y `Privacy and legal`. Pushes `/legal`.
- Second card (mt 16): row `Delete Account` (Feather `trash-2` and text `accentText`) + chevron; a11y `Delete account`, `testID delete-account-button`.
- Rows: padding 16 x 20, icon gap 12.

### 13.1 Edit Profile sheet

- `Edit Profile` (h2, mb 24). Fields (caption muted visual label hidden from VoiceOver, input height 52, border 1 `#414042`, radius 12, padding 16, 16 pt Inter 400, bg `#212125`):
  - `Name`, placeholder `Anonymous`, a11y `Name`.
  - `Email`, placeholder `your@email.com`, email keyboard, no autocap or autocorrect, a11y `Email`.
  - `Phone Number`, placeholder `(555) 123-4567`, phone pad, live formatted, a11y `Phone number`.
  - `ZIP Code`, placeholder `32224`, number pad, max length 10, a11y `ZIP code`.
- Validation (all optional; empty is allowed and clears the field):
  - email set and fails `^[^\s@]+@[^\s@]+\.[^\s@]{2,}$` -> `That email doesn’t look right.` (U+2019)
  - phone digits set and not 10 -> `Please enter a 10-digit phone number.`
  - zip set and fails `^\d{5}(-\d{4})?$` -> `Please enter a 5-digit ZIP code.`
  - The error is attached as the field's a11y hint and shown below the inputs (bodySm `accentText`, live polite).
- Save button `Save` / `Saving...` (mt 12): `PATCH /api/users/me` with `{name: trimmed, email, phoneNumber: formatted or "", zipCode}`. Success writes the returned profile into the user cache and closes. Error: `We couldn't save your changes. Your edits are still here, so please try again.` Sheet cannot close while saving.

### 13.2 Campus picker sheet

- `Select Campus` (h2, mb 24); optional error (bodySm `accentText`, `testID campus-error`): `We couldn't change your campus. Check your connection and try again.`
- Scroll max height 400: ghost rows (padding 16 vertical, hairline bottom `#414042`), body medium name, Feather `check` 20 `accent` on current. Tap -> `PATCH /api/users/me {campusId}`; success updates cache and closes. Disabled while saving.

### 13.3 Delete account

Modal (no close while deleting):

- `Delete Account?` / `This permanently deletes your name, email, phone, ZIP, and all of your walks, routes, and reflections from our servers, and removes your walks from the community map. This can't be undone.`
- Error line (bodySm `accentText`, live polite).
- outline `Delete Everything` / `Deleting...` (label and border `accentText`, `testID delete-account-confirm`); primary `Keep My Account`.

Sequence:

1. Mark deleting at once.
2. Suspend outbox uploads and wait for any in-flight flush.
3. `DELETE /api/users/me` (204). Success -> finish.
4. Failure: `GET /api/users/me`. 404/410 or an empty profile (no name, campusId, email, phone, zip) -> deleted -> finish. Profile with details -> resume uploads, error `We couldn't delete your account. Please check your connection and try again.` Unreachable -> keep uploads suspended (until relaunch or retry), error `We couldn't reach the server to confirm your account was deleted. Please check your connection and try again.`
5. Unexpected throw: `We couldn't finish deleting this device's data. Please try again.`

- Finish: purge ALL walk data including the outbox and the persisted files, clear device id (Keychain + legacy), clear registration status, clear the query cache, resume uploads, close modal, `replace('/register')`.

---

## 14. Registration, onboarding, legal

### 14.1 Register (`app/register.tsx`)

- Shown once when the user has no campus and no registration status. Swipe back disabled.
- Keyboard-aware scroll, padding 24, top safe + 32, bottom safe + 32.
- Header (centered, mb 40): 72 x 72 logo tile bg `accent` radius 20 with Feather `map-pin` 34 `#F9F7F4` (mb 28); church name from `church.json`, uppercased (40/48 Inter 700, spacing 2; Swift shrinks long names to fit two lines); app name (h3 muted regular, mt 4); `Cover your city in prayer, together.` (body, mt 28, centered).
- Fields (mb 20 each; caption muted uppercase-styled label, spacing 1, mb 8, hidden from VoiceOver; input bg `#2C2C31`, radius 12, padding 16, 16 pt Inter 400, border 1 transparent or `accentText` on error; error caption `accentText` mt 6 live polite; error also the a11y hint):
  - `NAME` / a11y `Name` / placeholder `Your name` / words autocap / autofill name / `register-name`
  - `EMAIL ADDRESS` / `Email address` / `your@email.com` / email keyboard / `register-email`
  - `PHONE NUMBER` / `Phone number` / `(555) 555-5555` / phone pad, live formatted / autofill tel / `register-phone`
  - `ZIP CODE` / `Zip code` / `12345` / number pad, digits only, max 5 / autofill postal code / `register-zip`
- Typing in a field clears its error and the form error.
- Validation (all required): `Please enter your name.`; `Please enter your email address.` / `That email doesn’t look right.`; `Please enter your phone number.` / `Please enter a 10-digit US phone number.`; `Please enter your zip code.` / `Zip code should be 5 digits.` The first error is announced to VoiceOver.
- Form error (bodySm `accentText`, centered, `register-form-error`): `Something went wrong saving your info. Please try again.` (also announced).
- Button lg `Get Started` / `Saving...` (`register-submit`): `PATCH /api/users/me` with trimmed name, email, formatted phone, zip; success caches the user, stores `registered`, replaces to onboarding.
- Link `Continue without signing in` (bodySm muted, a11y same, `register-skip`): stores `skipped`, replaces to onboarding.
- Legal note (mt 24, centered): caption muted `We use this to follow up with prayer-walk participants. We never sell your data.` + link `Read our Privacy Policy` (caption semibold `accentText`, role link, a11y `Read the privacy policy`, `register-privacy-link`) -> `/legal`. Required by App Store guideline 5.1.1(i).
- Phone formatting: digits only, max 10: `(555`, `(555) 555`, `(555) 555-1234`.

### 14.2 Onboarding (`app/onboarding.tsx`)

- Top padding safe + 32, padding 24, bottom 120.
- `Which campus do you attend?` (h3, mb 4); `This helps us organize community coverage across the city.` (bodySm muted, mb 16).
- Loading or refetching: large spinner `accent`.
- Load failed (error, or zero campuses after load): card padding 20: `We couldn't load the campus list` (body medium), `This needs an internet connection. Check your signal or Wi-Fi and try again.` (bodySm muted), Button `Try Again` (`onboarding-retry`).
- Else list (gap 12): one Button per campus, left aligned, padding 20; selected primary, others secondary.
- Footer (absolute, top border, padding 24, bottom 40): error (bodySm `accent`, centered) `We couldn't save your campus. Check your connection and try again.`; Button lg `Continue` / `Saving...`, disabled until a campus is selected. Success: cache + invalidate user, `replace('/(tabs)')`.

### 14.3 Privacy & Legal (`app/legal.tsx`, modal)

- Header: ghost icon `x` 24 (a11y `Close`), centered h3 `Privacy & Legal`, 44 spacer, hairline bottom border, top padding 12.
- Content padding 24, bottom 60. `Privacy Policy` (h2, mb 8). Subtitle bodySm muted, mb 32: `<church.name> <app.name> app` newline `Effective <date>`.
- Sections: h3 title (mb 8); paragraphs body muted, line height 24, mb 12; section mb 24.
- Sections in order: What We Collect, How We Use It, Location Data, Reflections, Offline Mode, Retention & Deletion, Scripture, Contact Us (plus the stories and age sections the current apps carry).
- The copy lives in `app/legal.tsx` (Expo) and `Views/Legal/LegalView.swift` (Swift) and must stay the same in both, and match the web policy (`artifacts/privacy-policy`). Church name, contact email, website and the Scripture notice come from `church.json`. Two values are set by hand in both apps before launch: the effective date (`SET-EFFECTIVE-DATE` placeholder) and the hosting sentence (where the server and database run).
- Have the church approve the privacy text before launch. See 15.1 for the feed details the copy must describe.

---

## 15. Inconsistencies and quirks found (decide: copy or fix)

1. **Legal copy vs server feed.** Legal says the feed shows "number of areas" and "walk time rounded to the hour". The server now sends no cell count, the calendar date only in the church's time zone (12:00 UTC), and duration rounded to 5 minutes (`openapi.yaml` CommunityWalk). Update the copy in all privacy surfaces together if fixed.
2. **Duration differs by screen.** Walk timer and Summary "Duration" show active time (pauses excluded). Walk cards and Profile "Minutes" use server wall clock `endedAt - startedAt` (pauses included).
3. **Areas count differs.** Walk and Summary show client cells; the server recomputes cells from the route and keeps start/end 200 m personal, so history may show a different count.
4. **Raw HTTP error shown to members.** On a permanent save failure Summary shows `lastError`, which is the network layer message, e.g. `HTTP 400 Bad Request: <server message>`.
5. **Validation rules differ between Register and Profile.** Register: ZIP exactly 5 digits, phone message says "10-digit US phone number". Profile: ZIP+4 allowed (max 10), message "Please enter a 5-digit ZIP code.", phone message without "US". Profile clearing a field sends an empty string, not null.
6. **Campaign card needs a campus.** The query is disabled when the user has no campus, even though the server has an org-wide fallback campaign.
7. **Delete with unknown outcome** leaves uploads suspended only in memory; a relaunch re-enables them.
8. **System relaunch.** Expo also monitors significant location changes, so iOS can relaunch the app in the background after a system kill, but the store then marks the walk interrupted and stops updates. Recording does not continue by itself.
9. **Walk prompts width** is read once at module load (fine in portrait-only).
10. **Error text color on Summary and Onboarding** uses `accent` (fill color, low contrast as text), unlike the text-safe `accentText` used elsewhere.
11. **Web map stub** label uses the old muted `#8E8E93`; web only, not needed.
12. **Walk screen GPS quality** counts every fix the OS delivers, including fixes `addPoint` later drops for staleness or movement rules; the banner reflects accuracy only.
13. **Read-aloud audio session**: the Expo app sets no audio session category, so playback follows iOS defaults.
14. **Android-only paths** (coarse permission modal, foreground notification, Feather tab icons) are not needed for an iOS-only rebuild but the copy is listed above.

---

## 16. API contract summary (`lib/api-spec/openapi.yaml`)

All under `https://<api.domain>/api`, bearer device id on every call. `CONTRACTS.md` has the full request and response shapes.

| Method | Path                           | Used by                                   | Notes                                                                                             |
| ------ | ------------------------------ | ----------------------------------------- | ------------------------------------------------------------------------------------------------- |
| GET    | `/campuses`                    | Onboarding, Profile                       | `[{id, name}]` sorted by name                                                                     |
| GET    | `/users/me`                    | Map, Walk, Summary, Profile, delete check | Never creates a row; unknown device gets an empty profile `{id, name:null, ...}`                  |
| PATCH  | `/users/me`                    | Register, Onboarding, Profile             | Creates on first use; `name<=120`, `email<=254`, `phoneNumber<=32`, `zipCode<=10`, `campusId`     |
| DELETE | `/users/me`                    | Profile                                   | 204                                                                                               |
| POST   | `/walks`                       | Outbox                                    | Idempotent on clientWalkId; 201; 400 invalid; 429 rate/day cap                                    |
| GET    | `/walks?page&limit`            | My Walks                                  | `{walks, page, totalPages, total}`; limit 1...100                                                 |
| GET    | `/walks/stats?tzOffsetMinutes` | Profile                                   | `{totalWalks, totalMiles, totalMinutes, totalCells, currentStreak}`; offset -840...840            |
| GET    | `/walks/community?page&limit`  | All Walks                                 | no route, reflection, or cellCount                                                                |
| GET    | `/walks/{id}`                  | unused                                    | detail with routeJson and cells (available for a future walk detail screen)                       |
| GET    | `/coverage[?personal=true]`    | Map                                       | `[{h3Index, walkCount}]`                                                                          |
| GET    | `/coverage/stats`              | All Walks                                 | `{totalCells, totalWalks, totalMiles, totalWalkers}`                                              |
| GET    | `/campaigns/active?campusId`   | Map                                       | `{hasCampaign, id, name, goalPct, campusId, progressPct, coveredCount, targetCount, zoneH3Cells}` |
| GET    | `/healthz`                     | unused by app                             |                                                                                                   |

Use `type: number` semantics (decode numbers as Double, ints where server rounds).

---

## 17. Accessibility checklist

- [ ] Every icon-only button has the a11y label listed above.
- [ ] Toggle chips expose selected/checked state; segmented control uses tab roles.
- [ ] Form errors are attached to their fields (hint) and announced (live region or announcement).
- [ ] Modal and sheet backdrops are hidden from VoiceOver; escape gesture closes them.
- [ ] Muted text (`brand.muted`) and accent text (`brand.accentText`) meet 4.5:1 on `brand.background` and `brand.card`. Check this whenever you change the brand colors.
- [ ] Dynamic Type supported with stat caps at 1.4x (STAT_MAX_FONT_SCALE in the screen files).

---

## 18. Test parity

Port the behavior covered by the Expo unit tests:

- `lib/__tests__/`: account-deletion-check, contact-format, custom-fetch-timeout, device-id, geo, gps-quality, h3, map-region, party, walk-format.
- `lib/state/__tests__/`: account-deletion, outbox-retry, walk-actions, walk-store-ended, walk-store-gps, walk-store-persistence, walk-store-resume, walk-store-tracking.
- Manual on a real iPhone: locked-phone walk keeps recording with the blue pill; force quit mid-walk then relaunch shows the interrupted card and resumes; offline save queues and uploads on reconnect.
