# Prayer Walk

A free, open-source app that helps a church pray over its neighborhoods. Members record GPS-tracked prayer walks with guided prayer prompts and Scripture. Each walk turns into hexagon "coverage" cells on a shared, anonymous community map, so the church can watch its city being covered in prayer.

This repository has everything a church needs to run its own copy:

| Folder | What it is |
|---|---|
| `artifacts/prayer-walk-ios/` | The **iPhone app**, native SwiftUI (iOS 17+). |
| `artifacts/prayer-walk/` | The **Android app**, Expo / React Native. (It can also build for iOS, but the Swift app is the one meant for the App Store.) |
| `artifacts/api-server/` | The **API server**, Node + Express + Postgres. Both apps talk to it. |
| `artifacts/privacy-policy/` | The **privacy policy and support pages** the app stores require. The API server hosts them at `/privacy/` and `/privacy/support/`. |
| `lib/church-config/church.json` | **The one file you edit to make the app yours**: name, colors, store IDs, server address, campuses, map, Scripture notice, privacy date. |
| `content/` | Prayer prompts, the prayer-walking guide, Bible passages and their text. Shared by both apps. |
| `lib/` (other folders) | Shared code: database schema, API contract, hex grid, age rules. |
| `docs/parity/` | What every screen does, so the iPhone and Android apps stay feature-for-feature the same. |

Nothing here is tied to any particular church. It ships as **"Example Church"** with placeholder values, a neutral blue theme and a placeholder icon. No API keys, passwords or accounts are included: you create your own.

## Features

- **Walk recording** with GPS that keeps working while the phone is locked, pause and resume, crash recovery, and offline saving (walks upload when the phone is back online).
- **Coverage map**: your walks and everyone's walks as hexagons; zoomed out, walks group into hotspots. Public coverage hides the area near where each walk starts and ends, so nobody's home can be found.
- **Prayer prompts and Scripture** during a walk, plus a prayer-walking guide. Ships with the **Berean Standard Bible** (public domain).
- **Stats and streaks**: miles, area covered, walk history.
- **Optional profile** (name, email, phone, ZIP, campus) with an age gate: 13+ to create a profile, 18+ to host. Anyone can walk without a profile.
- **Stories**: walkers share what God did on a walk. Every story waits for staff approval on a password-protected review page before anyone sees it. Walkers can report and block stories.
- **Account deletion** from inside the app (required by both app stores).
- **Optional read-aloud**: drop in your own audio recordings of the prompts and passages and a listen button appears.
- **Staff stats endpoint** (aggregates only) for a dashboard you can build.

## How to get your own copy running

1. **Read [docs/SETUP.md](docs/SETUP.md).** It walks through every step in order: accounts to create, deploying the server, building both apps and submitting them to the stores.
2. **Make it yours with [docs/CUSTOMIZE.md](docs/CUSTOMIZE.md):** every field in `church.json`, your icon, your prayer content, and optional audio.
3. **Store submission checklists:**
   - iPhone: [`artifacts/prayer-walk-ios/LAUNCH-CHECKLIST.md`](artifacts/prayer-walk-ios/LAUNCH-CHECKLIST.md) and [`APP_STORE_COMPLIANCE.md`](artifacts/prayer-walk-ios/APP_STORE_COMPLIANCE.md)
   - Android: [`artifacts/prayer-walk/LAUNCH-CHECKLIST.md`](artifacts/prayer-walk/LAUNCH-CHECKLIST.md) and [`GOOGLE_PLAY_LISTING.md`](artifacts/prayer-walk/GOOGLE_PLAY_LISTING.md)
   - Listing text templates: [`artifacts/prayer-walk/APP_STORE_LISTING.md`](artifacts/prayer-walk/APP_STORE_LISTING.md)

### The short version

```bash
# 1. Tools: Node 22+, pnpm 10, Postgres 16. For iPhone: a Mac with Xcode 16+ and XcodeGen.
corepack enable && pnpm install

# 2. Make it yours
$EDITOR lib/church-config/church.json
pnpm run church:apply          # checks church.json and updates the iPhone app's generated files

# 3. Run the server locally
createdb prayerwalk_dev
export DATABASE_URL=postgres://localhost/prayerwalk_dev
pnpm --filter @workspace/db run migrate
pnpm --filter @workspace/api-server exec tsx scripts/seed.ts --demo   # your campuses + fake map coverage
PORT=8080 pnpm --filter @workspace/api-server run dev

# 4. Run the Android/Expo app against it
cp artifacts/prayer-walk/.env.example artifacts/prayer-walk/.env
pnpm --filter @workspace/prayer-walk run dev

# 5. Run the iPhone app (on a Mac)
cd artifacts/prayer-walk-ios && xcodegen generate && open PrayerWalk.xcodeproj

# Checks
pnpm run typecheck
pnpm --filter @workspace/prayer-walk test
pnpm --filter @workspace/api-server test     # database tests need TEST_DATABASE_URL
```

## What your church needs to supply

| Item | Why | Cost (approx.) |
|---|---|---|
| Apple Developer Program membership, enrolled as your church | Publish the iPhone app | $99 / year. Organization enrollment needs a D-U-N-S number and can take 1 to 2 weeks. |
| Google Play developer account, as your church | Publish the Android app | $25 once. An organization account avoids the closed-testing period required of new personal accounts. |
| A Mac with Xcode | Build the iPhone app | |
| An Expo account | Build the Android app in the cloud (EAS) | Free tier is enough to start |
| Hosting for the server + a Postgres database | Both apps need it. The repo is set up for [Railway](https://railway.com) but runs on any Docker host. | About $5 to $20 / month at church scale |
| A domain or subdomain for the server, e.g. `prayer-walk.yourchurch.org` | It is built into each app. Pick it before the first build. | |
| A Google Maps API key (Android only) | The Android map | Free at church scale, but the Google Cloud project needs billing turned on |
| Your branding | App name, 1024 x 1024 icon, colors, store screenshots | |
| Your content | Campus list, prayer prompts (ours are a starting point), privacy contact email | |
| A staff member for Stories | Approves stories before they appear | |

## Scripture and content licensing

- The Bible text in `content/passage-text.json` is the **Berean Standard Bible**, which its publisher dedicated to the public domain on April 30, 2023 ([terms](https://berean.bible/terms.htm)). You may use it freely.
- To use a different translation, replace the text in `content/passage-text.json` and the `scripture` block in `church.json`, and follow that publisher's rules. Many modern translations limit how many verses an app may include, require a specific copyright notice, or do not allow their text in openly licensed projects or to be read by AI-generated voices. Check before you ship, and keep licensed text out of any public fork.
- The prayer prompts and guide in `content/` were written for this project and are covered by the same Apache 2.0 license as the code. Change them freely.
- **Audio is not included.** If you add recordings, use voices and text you have the rights to.

## License

Prayer Walk was created by [Ministry Builders](https://ministrybuilders.com) and is shared under the [Apache License 2.0](LICENSE). You may use, change and publish this for your church, including in the app stores, at no cost. In return:

- **Give credit.** Keep the [NOTICE](NOTICE) file and the license with any copy of the code, and include the NOTICE text wherever your app or website lists open-source credits (for example an "About" or "Open-source licenses" screen).
- **Say what you changed.** Modified files should carry a note that you changed them.
- There is no warranty, and the license doesn't let you use anyone's name or logo to promote your app.

## For developers and AI coding assistants

[CLAUDE.md](CLAUDE.md) is a dense technical map of the codebase: architecture, privacy rules, gotchas, and conventions. Read it before changing code. The project rule is **feature parity**: every change ships in both the iPhone (Swift) and Android (Expo) apps.
