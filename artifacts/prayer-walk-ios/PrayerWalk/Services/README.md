# Core services (non-UI)

Everything here is `@MainActor`. Stores are `@Observable`: read their properties in a view and SwiftUI updates on change. Behavior ports `artifacts/prayer-walk/lib` one to one; see `docs/parity/CONTRACTS.md`, `FEATURES.md` and `DECISIONS.md`.

## Wiring the app

```swift
@main
struct PrayerWalkApp: App {
    @State private var services = AppServices()
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(services)
                .environment(services.session)
                .environment(services.data)
                .environment(services.walkStore)
                .environment(services.recorder)
                .environment(services.outbox)
                .environment(services.speech)
                .task { await services.bootstrap() }
        }
        .onChange(of: scenePhase) { _, phase in services.scenePhaseChanged(phase) }
    }
}
```

`AppServices.init` builds every service; the walk store loads its saved state from disk. `bootstrap()` stops stray location updates, re-checks an unconfirmed account deletion, starts the outbox scheduler, the network monitor and the 10-minute refresh, then loads the profile. `scenePhaseChanged` handles foreground (flush outbox with reset backoff, restart updates if they died mid-walk, refetch loaded data) and background (write the walk to disk, stop timers).

In views: `@Environment(SessionStore.self) private var session`.

## SessionStore (identity, profile, campuses, delete)

| Member                                                                 | Notes                                                                                                                                  |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `profile: UserProfile?`, `isLoadingProfile`, `profileError: APIError?` | `loadProfile()` (GET /users/me, one retry).                                                                                            |
| `campusId`, `campusName`                                               | Convenience. `campusName` needs `campuses` loaded.                                                                                     |
| `entryRoute: EntryRoute`                                               | `.unknown` (not loaded or failed: stay on Map), `.register`, `.onboarding`, `.home`. Map tab routes on this.                           |
| `registrationStatus: RegistrationStatus?`                              | `markRegistrationDone(.registered / .skipped)`, `clearRegistrationStatus()`. Stored under the RN key.                                  |
| `register(name:email:phone:zip:) async throws`                         | Register screen PATCH, then marks `registered`. Validate first with `ContactFormat`.                                                   |
| `saveContactDetails(name:email:phone:zip:) async throws`               | Profile editor. Empty fields send `null` (DECISIONS 5). Phone is formatted for you.                                                    |
| `setCampus(_:) async throws`                                           | Onboarding and campus picker.                                                                                                          |
| `updateProfile(_ UserProfileUpdate) async throws`                      | Raw PATCH (`.unchanged` / `.clear` / `.set`).                                                                                          |
| `campuses`, `isLoadingCampuses`, `campusesError`, `loadCampuses()`     | No client fallback list: show Retry on error or empty.                                                                                 |
| `deleteAccount() async -> DeleteAccountOutcome`                        | `.deleted` (go to Register), `.failed(message)`, `.unconfirmed(message)`. Messages are the RN copy. `isDeleting` drives "Deleting...". |

Thrown errors are `APIError`. Show plain copy to members; `error.message` is the raw network text for logs only (DECISIONS 4).

## DataStore (server data)

| Property                                                          | Load                                                  | Notes                                                                                                                                         |
| ----------------------------------------------------------------- | ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `myWalks: PagedList<Walk>`                                        | `refreshMyWalks()`, `loadMoreMyWalks()`               | 20 per page, `hasMore`, `isLoadingMore`. Refresh refetches every loaded page; loadMore clears `error` first.                                                                                                      |
| `stats: Resource<WalkStats>`                                      | `loadStats()`                                         | Sends the device timezone offset.                                                                                                             |
| `personalCoverage`, `communityCoverage: Resource<[CoverageCell]>` | `loadCoverage()` (both) or each                       | Community is never campus filtered.                                                                                                           |
| `coverageStats: Resource<CoverageStats>`                          | `loadCoverageStats()`                                 |                                                                                                                                               |
| `communityWalks: PagedList<CommunityWalk>`                        | `refreshCommunityWalks()`, `loadMoreCommunityWalks()` | Show `startedAt` as date only: `WalkFormat.formatCommunityDate`.                                                                              |
| `campaign: Resource<ActiveCampaign>`                              | `loadCampaign()`                                      | Uses `campaignCampusId` (kept in sync with the profile); nil asks for the org-wide campaign (DECISIONS 6). Hide the card when `!hasCampaign`. |

`Resource<V>` has `value`, `error`, `isLoading`, `loadedAt`, `hasLoaded`. Call loaders from `.task {}` on screen appear and from `.refreshable {}`. Uploads trigger `refreshAfterUpload()` automatically. Public snapshot data refreshes on :00/:10/:20... while active.

## WalkStore (walk state, persisted)

Observable state: `isTracking`, `isPaused`, `isRecording`, `pausedByUser`, `wasInterrupted`, `routePoints: [RoutePoint]`, `segmentBreaks`, `h3Cells`, `distanceMeters`, `distanceMiles`, `currentLat/currentLng` (blue dot), `partySize`, `startedAt/endedAt` (epoch ms), `walkId`, `walkSaved`, `reflectionDraft`, `outbox`.

| Member                                                                                                                                   | Use                                                                                                                            |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `activeMs(now:)`                                                                                                                         | Walk timer (pauses excluded). Drive with `TimelineView(.periodic(from: .now, by: 1))`. Format with `WalkFormat.formatElapsed`. |
| `hasActiveWalk`, `hasUnsavedEndedWalk`, `isStaleInterruptedWalk()`                                                                       | Walk screen entry decision (FEATURES 4.2) and the Map interrupted card.                                                        |
| `canSaveWalk`                                                                                                                            | False with zero points: Summary offers Discard only.                                                                           |
| `setPartySize(_:)`, `setReflectionDraft(_:)`                                                                                             | Reflection draft survives an app kill.                                                                                         |
| `endWalkInProgress()`                                                                                                                    | Map card "End and review": ends an interrupted/paused walk at its last activity.                                               |
| `endWalk(at:)`                                                                                                                           | Stale modal "End": pass `lastWalkActivityAt`.                                                                                  |
| `clearInterrupted()`, `reset()`                                                                                                          | Done / Discard on Summary call `reset()`.                                                                                      |
| `summary() -> WalkSummaryData`                                                                                                           | Snapshot for the Summary screen.                                                                                               |
| `buildPayload(reflection:campusId:)`                                                                                                     | Summary Save. Stable `clientWalkId`.                                                                                           |
| `enqueueWalk(_:) throws`, `updateOutboxReflection(id:reflection:) throws`, `deferOutboxItem(id:) throws`, `removeOutboxItem(id:) throws` | Durable before returning. A throw means "couldn't secure this walk".                                                           |
| `WalkStore.isValidationFailure(item)`                                                                                                    | Hide "Keep for later" for 400/413/422.                                                                                         |

Map drawing: `MapGeometry.splitRouteSegments(routePoints, segmentBreaks:)` gives polylines (never bridge a gap). `MapGeometry.regionForRoute(points, fallback:)` frames a route.

## WalkRecorder (location)

| Member                                                                  | Use                                                                                                      |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `beginWalk(partySize:) async -> Bool`                                   | Asks When In Use if needed, starts the walk and updates. False = denied: show the location modal.        |
| `pause()`, `resume() async -> Bool`                                     | Pause/Resume buttons.                                                                                    |
| `resumeInterruptedWalk() async -> Bool`                                 | Auto resume after a kill (clear flag, resume, segment break, restart). Show the "resumed" banner.        |
| `endWalk(at:) -> WalkSummaryData`                                       | End button. Updates stop on their own.                                                                   |
| `status: WalkLocationStatus?`                                           | Banner: `ok == false` with `message` (Precise Location off, weak GPS, or failed). Nil or ok = no banner. |
| `permission`, `hasPreciseLocation`, `isUpdating`, `requestPermission()` | Permission UI.                                                                                           |
| `currentLocation() async -> CLLocation?`                                | One-shot fix to center the home map (never prompts unless already decided).                              |

Updates stop by themselves whenever recording stops (pause, end, reset, delete). Losing location access mid-walk auto-pauses (`pausedByUser == false`).

## Outbox (uploads)

| Member                                                           | Use                                                             |
| ---------------------------------------------------------------- | --------------------------------------------------------------- |
| `items`, `queuedCount`, `failedCount`, `item(id:)`               | Walks tab outbox rows.                                          |
| `uploadQueuedWalk(id:retry:) async -> .uploaded/.queued/.failed` | Summary Save step 4 (25 s cap; upload continues in background). |
| `retry(ids:) async`                                              | Retry button.                                                   |
| `flush(resetBackoff:onlyIds:) async -> OutboxFlushResult`        | Pull to refresh on Walks.                                       |
| `endWalkAndQueue(campusId:) throws -> .queued/.empty`            | Map "End it and start new".                                     |
| `isOnline`, `isFlushing`, `uploadsSuspended`                     | Status text.                                                    |

Scheduling, backoff, NWPathMonitor and foreground flushes are automatic once `bootstrap()` ran.

Save flow on Summary (FEATURES 10.2):

```swift
let payload = walkStore.buildPayload(reflection: draft.isEmpty ? nil : draft, campusId: session.campusId)
try walkStore.enqueueWalk(payload)            // or updateOutboxReflection on Retry
switch await outbox.uploadQueuedWalk(id: payload.clientWalkId, retry: isRetry) {
case .uploaded: ...  // saved
case .queued: ...    // will upload later
case .failed: ...    // show plain copy; offer Keep for later unless WalkStore.isValidationFailure(item)
}
```

## SpeechService

`speak(prompt:)`, `speak(passageId:)`, `toggle(prompt:)`, `toggle(passageId:)`, `stop()`. State: `isSpeaking`, `speakingId` (the prompt or passage id), `isPlayingRecording`.

- Optional. Plays a bundled recording `prompt-<id>.m4a` / `passage-<id>.m4a` that a church adds to Resources/Audio (see the README there; none ship with the template). There is no device text-to-speech.
- `hasRecording(prompt:)` / `hasRecording(passageId:)`: views show the listen button only when this is true, so there is never a dead button.
- Call `stop()` on filter change, page change, dismiss, tab switch and Back. Audio session `.playback/.spokenAudio/.duckOthers`, deactivated when done.

## Content and pure helpers

- `ContentLibrary`: `prompts`, `promptThemes`, `prompts(themes:)` (empty set = all), `passages`, `passageThemes`, `passageText(for:)`, `passageTranslation`, `passageAbbreviation`, `passageNotice`, `passageURL` (from `ChurchConfig.Scripture`), `guide` (guide.json, with a built-in fallback). `PrayerPrompt.speechText`.
- `CampusCoordinates.coordinate(for:)`, `.defaultCenter` (both from `ChurchConfig`); `MapRegionSpec.defaultRegion`.
- `HexGrid` (reference latitude from `ChurchConfig.referenceLatitude`, which must match the server): `cellId(lat:lng:)`, `cornerCoordinates(_:)`, `centerCoordinate(_:)`, `isValidCellId(_:)`.
- `MapGeometry.processCells(cells, region:)`: viewport cull, top 300, log alpha 0.1...0.8. Fill colors `communityRGB` (50,120,200) and `personalRGB` (180,50,35); draw personal over community. `MapRegionSpec(mkRegion)`.
- `WalkFormat`: `formatRelativeDate`, `formatCommunityDate`, `formatDurationBetween`, `formatWalkStartTime`, `formatElapsed`, `formatMinutes`, `parseWalkDate`.
- `Party`: `clamp`, `describe` ("Just me", "Me and 1 other person"...), `presets`.
- `ContactFormat`: `formatPhone`, `isValidEmail`, `isValidZip` (5 digits or ZIP+4), `validateOptional(email:phone:zip:)`, and the shared messages.
- `Geo`: constants and `haversineMeters`, `metersToMiles`.

## Storage

- Walk state and outbox: `Application Support/<bundle id>/PrayerWalkStore/prayer-walk-store.json` and `prayer-walk-outbox.json`, the same JSON shape the Expo app keeps in AsyncStorage.
- Device id: Keychain item in the expo-secure-store shape (service `app:no-auth`, account `Data("prayer-walk-device-id")`).
- Registration status: UserDefaults `prayer-walk-registration-status`. Suspended uploads: `pw.outbox.uploadsSuspended`.
