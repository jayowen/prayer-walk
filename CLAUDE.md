# Prayer Walk: notes for developers and AI coding assistants

A church prayer-walk app. Members record GPS-tracked prayer walks with guided prompts and Scripture; routes convert to hexagonal coverage cells on a shared, anonymous community map. Includes streaks, mileage/area stats, Stories (moderated testimonies), an age-gated optional profile, and offline-safe saving. Two apps (native SwiftUI for iPhone, Expo for Android) share one API server.

## Rules

- **Feature parity:** every feature or change ships in BOTH the Swift iPhone app (`artifacts/prayer-walk-ios`) and the Expo app (`artifacts/prayer-walk`). `docs/parity/FEATURES.md` (what each screen does), `CONTRACTS.md` (API shapes, storage keys, hex vectors) and `DECISIONS.md` (where the Swift app deliberately differs) are the parity references: update them with the change.
- **Church-specific values live only in `lib/church-config/church.json`** (name, emails, website, time zone, app name/scheme, iOS bundle id, Apple team id, Android package, Expo slug/owner/project id, API domain, brand colors, hex reference latitude, default map center, campuses, Scripture notice, privacy effective date and hosting line). Never hard-code them. After editing it, run `pnpm run church:apply`, which validates it and regenerates the Swift files and content copies (below). `pnpm run church:check` fails if those are stale.
- **Content lives in `/content`** (`prompts.json`, `passages.json`, `passage-text.json`, `guide.json`). `church:apply` copies it into `artifacts/prayer-walk/lib/content/` and `artifacts/prayer-walk-ios/PrayerWalk/Resources/Data/`; edit `/content`, never the copies.
- No secrets in the repo. Server secrets are env vars; the Android Maps key is an EAS secret.

## Shared config plumbing

- `@workspace/church-config` (`lib/church-config/src/index.ts`) exports the typed `churchConfig`. The server, the Expo app, `lib/hexgrid` and the privacy site import it. Expo's `app.config.js` and `scripts/preflight.js` `require` the JSON.
- `scripts/apply-church-config.mjs` writes `artifacts/prayer-walk-ios/PrayerWalk/Config/ChurchConfig.swift` (enum `ChurchConfig`) and `artifacts/prayer-walk-ios/Config/Church.xcconfig` (PRODUCT_BUNDLE_IDENTIFIER, DEVELOPMENT_TEAM, APP_DISPLAY_NAME, APP_URL_SCHEME, API_BASE_URL; `project.yml` uses it via `configFiles`). Both are generated: never hand-edit.

## Architecture

- **`artifacts/prayer-walk/`**: Expo app (SDK 54, expo-router, dark theme, brand colors from church.json via `constants/colors.ts`). Key modules:
  - `lib/h3.ts` re-exports `@workspace/hexgrid`: pure-JS flat-top hex grid (axial q,r; Web Mercator; 175 m edge calibrated at `map.referenceLatitude`; cell ids `h2_<q>_<r>`). Never use h3-js (WASM breaks RN). Changing the reference latitude renumbers every cell: set it once before launch.
  - `lib/state/walk-store.ts`: Zustand + persist walk store. GPS filtering (35 m accuracy; movement must exceed max(8 m, both fixes' accuracy); fixes before walk start/last resume or out of order are dropped, but late-arriving fixes are kept (Android delivers locked-screen fixes in batches up to ~60 s late); a >= 25 m step is credited when implied speed <= 4 m/s and gap <= 60 s, otherwise it becomes a jump anchor), segment breaks (never bridge GPS gaps), 4 s throttled AsyncStorage persistence via `lib/state/split-persist-storage.ts` (outbox under its own key `prayer-walk-outbox`; store `version: 1` with `migrate`; unreadable data hydrates empty instead of hanging), persisted reflection draft, crash recovery (persists lastResumeAt, lastFixAt, pausedByUser), offline outbox with backoff (only 400/413/422 are permanent failures) plus `lib/state/outbox-scheduler.ts` timers, idempotent saves via `clientWalkId`.
  - `lib/location/gps-quality.ts`: counts fixes rejected by the accuracy filter. 5 in a row at >= 500 m means Precise Location is off (Walk screen banner with Open Settings); 35-500 m shows a weak-signal note. Android blocks starting a walk with Approximate permission.
  - `lib/location/walk-location-task.ts`: expo-task-manager task started with `startLocationUpdatesAsync`, so a walk keeps recording while locked, with When In Use permission only. `UIBackgroundModes` is exactly `location` (`lib/config-plugins/with-location-background-mode-only.js` strips the `fetch` mode expo-task-manager adds; preflight enforces it). Expo Go cannot run the task and falls back to `watchPositionAsync`: test locking on a dev or store build.
  - `components/map.ts` / `map.web.tsx`: platform split for react-native-maps 1.20.1 (NOT in app.json plugins); `metro.config.js` aliases it to the web stub on web. Test the map on a real build, not Expo Go.
  - Identity: anonymous device id sent as bearer token via `setAuthTokenGetter`, stored with `expo-secure-store` (`prayer-walk-device-id`). The Swift app uses the same Keychain item shape.
  - Read-aloud is optional: `lib/recordings.ts` maps prompt/passage ids to bundled `.m4a` files (empty by default); the listen button is hidden when there is no recording.
  - `scripts/preflight.js` runs as `eas-build-pre-install`: rejects localhost/LAN/tunnel hosts, example.org values and an empty `privacy.effectiveDate` in production builds, and checks Info.plist background modes.
- **`artifacts/prayer-walk-ios/`**: SwiftUI app (iOS 17+, XcodeGen `project.yml`, Swift 5 mode). Ports the Expo app's behavior one to one (`PrayerWalk/Services/README.md`). Hex grid in `Services/HexGrid.swift` must stay identical to `lib/hexgrid` (`HexGridTests` pins vectors). Optional recordings go in `PrayerWalk/Resources/Audio/` (rerun `xcodegen generate`).
- **`artifacts/api-server/`**: Express API. Device-id bearer auth (`middlewares/device-auth.ts`); routes: campuses, users/me, walks (idempotent POST, list, stats with tz-aware streak, community feed that never selects routeJson/reflection), coverage, campaigns/active, stories, story review, admin stats. Zod validation from `@workspace/api-zod`. Dates the server formats use `church.timeZone` (`src/lib/church.ts`).
- **`lib/profile-policy/`**: `MINIMUM_PROFILE_AGE` (13) and `HOST_MINIMUM_AGE` (18), plus birth-date checks shared by apps and server. Adding a name, email, phone or ZIP needs a birth date at or over 13, once per profile (`PATCH /users/me` `birthDate`, 403 when under). The birth date is stored in `users.birth_date` (first accepted date sticks, never returned); the profile exposes `canHostWalks` for a future group-walk hosting feature, which must check it on the server. Under-age devices get a notice instead of the forms and can still walk. The privacy page states both numbers.
- **`lib/api-spec/openapi.yaml`**: API contract; codegen with `pnpm --filter @workspace/api-spec run codegen` (writes `lib/api-zod` and `lib/api-client-react`). Use `type: number`, not `integer` (orval emits zod-v4 `zod.int()` that breaks against zod 3).
- **`lib/db/`**: Drizzle schema: campuses (sentinel id `unassigned`), users (keyed by device id), walks (unique userId+clientWalkId), walk_cells, covered_cells (unique h3Index+campusId, walkCount), campaigns (jsonb zone cells), stories, story_reports, story_blocks. Schema changes: edit `lib/db/src/schema`, run `pnpm --filter @workspace/db run generate` to write a SQL migration into `lib/db/drizzle/`, commit it. `pnpm --filter @workspace/db run migrate` applies them. Never use `push` against production.
- Seed: `pnpm --filter @workspace/api-server exec tsx scripts/seed.ts` (container: `dist/seed.mjs`, run on every start) upserts the campuses from church.json, idempotent. `--demo` adds fake coverage around `map.defaultCenter` for local testing and is refused when `NODE_ENV=production`. Campaigns are never seeded; see docs/CUSTOMIZE.md to add one with SQL.
- **`artifacts/privacy-policy/`**: Vite SPA for the store privacy and support URLs, built with values from church.json and profile-policy. The API server serves it at `/privacy/` (fallback to index.html for `/privacy/support/`) with its own CSP. Fonts are self-hosted; no third-party requests.

## Public map privacy and abuse limits

- The server computes a walk's cells from `routeJson` with `@workspace/hexgrid`; client-sent cells are ignored. Claimed distance over 2x the route length is rejected.
- Public coverage excludes cells within 200 m of a walk's start or end, and anything past 300 public cells per device per 24 h. Personal cells keep everything.
- The community map, stats and feed refresh on fixed 10-minute boundaries (never on save), so one walk can't be diffed out. The feed shows date only and duration rounded to 5 minutes.
- 30 walks per device per 24 h (429). `GET /users/me` never creates a row; PATCH or the first walk does.

## Walker stories (testimonies)

- Walkers share a story (max 1,000 chars) from the Stories tab or the walk summary. They accept posting guidelines first (`STORY_GUIDELINES_VERSION` = 1, same number in the Expo app's `lib/stories.ts`, the server's `lib/stories.ts` and the Swift `StoryRules`; bump all three when the text changes).
- API in `routes/stories.ts`. Every story starts `pending`. The feed shows body, first name or "A walker", campus and month only; never user ids, walk ids, routes or dates.
- Staff approve or decline at `/review/stories` (`routes/story-review.ts`, server-rendered HTML, Basic auth with `STORY_REVIEW_PASSWORD`; unset means 404). Forms carry an HMAC token because browsers resend Basic credentials.
- The first report takes an approved story off the feed until staff re-approve; after that, reports are counted but don't hide it. Blocks are per device and by story id. 5 stories per device per 24 h. Account deletion removes stories, reports and blocks.

## Staff stats

- `GET /api/admin/stats` (`routes/admin.ts`) returns aggregates only, for a staff dashboard the church may build (called server to server). It needs the `X-Admin-Key` header matching `ADMIN_API_KEY`; unset means 404. Never add routes, reflections, neighborhoods, device ids or profile fields to it.

## Hosting

- `Dockerfile` builds the server and privacy site; the container runs migrations and the seed on start, then the server. Health check: `/api/healthz` (checks the database). `railway.json` configures Railway; if Railway warns about the config format, run `railway config migrate` and commit the result.
- Env vars: `DATABASE_URL`, `PORT` (set by host), `NODE_ENV=production`, `PUBLIC_DOMAIN` (= `api.domain`), optional `STORY_REVIEW_PASSWORD`, `ADMIN_API_KEY`, `ALLOWED_ORIGINS`, `LOG_LEVEL`. Full table in docs/SETUP.md.
- The API domain is built into each app binary: changing it means new app builds.
- Smoke test: `DOMAIN=<host> bash artifacts/api-server/scripts/smoke-test.sh` (21 checks; route starts at `SMOKE_LAT`/`SMOKE_LNG`, default mid-ocean; publishes nothing to the public map; deletes its test account). Locally add `BASE_URL=http://localhost:8080`.
- Logs never contain error messages, query params, routes or reflections: `serializeError` in `artifacts/api-server/src/lib/logger.ts` keeps only type, Postgres code and stack frames. Keep it on both pino and pino-http.

## Local development

- Typecheck from the repo root with `pnpm run typecheck`. It builds the shared libs first (`tsc --build`); a package typecheck on its own can fail on a fresh checkout.
- Mobile: `cp artifacts/prayer-walk/.env.example artifacts/prayer-walk/.env`, then `pnpm --filter @workspace/prayer-walk run dev`. `EXPO_PUBLIC_DOMAIN` overrides `api.domain`; `app/_layout.tsx` prefixes `https://` unless it starts with `http`, so write `http://localhost:8080` (simulator) or `http://<LAN IP>:8080` (phone).
- API: `createdb prayerwalk_dev`, then with `DATABASE_URL=postgres://localhost/prayerwalk_dev`: migrate, seed (`--demo` for fake coverage), `PORT=8080 pnpm --filter @workspace/api-server run dev`. Database tests need `TEST_DATABASE_URL` pointing at a throwaway, migrated database.
- iPhone: `pnpm run church:apply`, then `cd artifacts/prayer-walk-ios && xcodegen generate`. Tests: `xcodebuild test -scheme PrayerWalk -destination 'platform=iOS Simulator,name=iPhone 16'`.
- Release builds (Expo): EAS with `appVersionSource: remote` and `autoIncrement` on production, so the build number lives in EAS. `app.json` has no `ios.buildNumber`; don't add one.

## Conventions

- Design tokens: bg, card, text, muted, accent (fills), accentLight (fills/borders only), accentText (text-safe accent, must pass 4.5:1 on card) all from `church.json` `brand`. Prompt carousel uses gold `#C9A87C` on a dark gradient.
- Community cells red `rgba(180,50,35,α)` log-scaled; personal gold `rgba(201,168,124,α)` on top (same in both apps); max 300 polygons/layer, viewport-culled.
- Pressables (no TouchableOpacity), custom modals (never Alert.alert), no emojis in UI.

## Gotchas

- Drizzle scalar subqueries: column refs inside ``sql`(select ... )` `` render unqualified and can bind to the wrong table. Write table-qualified raw SQL there (see listMyWalks in `routes/walks.ts`).
- drizzle-orm 0.45 wraps Postgres errors: the code (e.g. `23505`) is on `err.cause.code`.
- Never force `brace-expansion` v5 workspace-wide: React Native 0.81 codegen uses minimatch 3, which needs brace-expansion 1.x, and iOS builds fail with `expand is not a function`.
- Native-only modules on Expo web: alias them to a stub in `metro.config.js` `resolveRequest`; platform-split files behind the `@/` alias did not resolve per platform.
- Store privacy URLs are an SPA: check the rendered page, not only HTTP 200, since the fallback returns 200 even for unknown routes.
- Bible text: only ship translations whose license allows it (the default BSB is public domain). Many translations forbid AI-generated audio of their text.
