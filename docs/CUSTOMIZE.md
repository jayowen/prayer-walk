# Customizing Prayer Walk for your church

Almost everything church-specific is in **one file**: `lib/church-config/church.json`. After any change to it, or to anything in `content/`, run from the repo root:

```bash
pnpm run church:apply
```

That checks the file for mistakes, regenerates the iPhone app's `Config/Church.xcconfig` and `PrayerWalk/Config/ChurchConfig.swift`, and copies `content/` into both apps. The server, Android app and privacy pages read `church.json` directly at build time. Commit the generated files too (`pnpm run church:check` fails when they are out of date, which is handy in CI).

## church.json, field by field

### `church`
| Field | Example | Used for |
|---|---|---|
| `name` | `"Grace Community Church"` | Shown in the app (register screen, legal page), privacy pages, story review page. |
| `website` | `"https://gracecommunity.org"` | Links in the legal and privacy pages. |
| `privacyEmail` | `"privacy@gracecommunity.org"` | Privacy contact in the apps and on the privacy page. Someone must read it. |
| `supportEmail` | `"help@gracecommunity.org"` | Support page. Can be the same as `privacyEmail`. |
| `timeZone` | `"America/New_York"` | IANA time zone for dates the server shows (feed dates, story months, staff stats weeks). |

### `app`
| Field | Example | Notes |
|---|---|---|
| `name` | `"Grace Prayer Walk"` | App name under the icon and in the stores. Keep it short (about 12 to 15 characters fits under an icon). |
| `scheme` | `"grace-prayer-walk"` | URL scheme. Lowercase letters, digits, dashes. |
| `iosBundleId` | `"org.gracecommunity.prayerwalk"` | iPhone app id. **Permanent after the first upload.** |
| `appleTeamId` | `"AB12CD34EF"` | Your 10-character Apple Team ID (developer.apple.com > Membership). |
| `androidPackage` | `"org.gracecommunity.prayerwalk"` | Android app id. **Permanent after the first upload.** No dashes. |
| `expoSlug` | `"grace-prayer-walk"` | Expo project slug. |
| `expoOwner` | `"grace-community"` | Your Expo account or organization. Fill in after `eas init`. |
| `easProjectId` | `"1234abcd-..."` | Printed by `eas init`. |

### `api`
| Field | Example | Notes |
|---|---|---|
| `domain` | `"prayer-walk.gracecommunity.org"` | Host name of your API server, no `https://`. Built into both apps, so set it before the first store build. Also set the server's `PUBLIC_DOMAIN` to the same value. Your privacy URL is `https://<domain>/privacy/` and support URL `https://<domain>/privacy/support/`. |

### `brand`
Hex colors (`#RRGGBB`). The app is dark-themed.

| Field | Default | Used for |
|---|---|---|
| `background` | `#212125` | Screen background, splash. |
| `card` | `#2C2C31` | Cards and sheets. |
| `text` | `#F9F7F4` | Main text. |
| `muted` | `#9A9AA0` | Secondary text. Keep it at least 4.5:1 contrast on `card`. |
| `accent` | `#2B5F7E` | Buttons and filled highlights (white text sits on it). |
| `accentLight` | `#3A7CA5` | Borders and lighter fills. Not for text. |
| `accentText` | `#7FB8DC` | Accent-colored **text** (links, numbers). Must be at least 4.5:1 on `card`. |

Check contrast with any WCAG contrast checker. Two hand-edited spots don't follow `brand`: the iPhone launch screen color (`artifacts/prayer-walk-ios/PrayerWalk/Resources/Assets.xcassets/LaunchBackground.colorset`) and the map's coverage colors (community red, personal gold), which are deliberately the same for every church.

### `map`
| Field | Example | Notes |
|---|---|---|
| `referenceLatitude` | `33.75` | Your city's latitude. Coverage hexagons are 175 m across the edge at this latitude. **Set it once before launch.** Changing it later renumbers every hexagon, so saved coverage no longer lines up. |
| `defaultCenter` | `{ "latitude": 33.75, "longitude": -84.39 }` | Where the map opens when the phone's location is unknown. |

### `campuses`
A list of `{ "id", "name", "latitude", "longitude" }`. Members pick one when they start; coverage and stats can be grouped by campus.

- `id`: lowercase letters, digits, dashes. Never change an id after launch (walks reference it). `unassigned` is reserved.
- `latitude` / `longitude`: the campus location, used to center the map. Leave both out for an online or non-physical campus.
- A single-campus church can list just one campus.
- The server adds and renames campuses from this list on every start. Removing one from the list does not delete it from the database (walks may point to it); delete it by hand if it has no data.

### `scripture`
| Field | Default |
|---|---|
| `translation` | `"Berean Standard Bible (BSB)"` |
| `abbreviation` | `"BSB"` (shown after references; can be `""`) |
| `notice` | Copyright or public-domain notice, shown with the passages and on the legal page. |
| `url` | Link shown with the passages. Can be `""`. |

If you change translations, also replace `content/passage-text.json`. See "Scripture" below.

### `privacy`
| Field | Example | Notes |
|---|---|---|
| `effectiveDate` | `"March 1, 2027"` | The date your privacy policy takes effect. Shown in both apps and on the privacy page. Release builds refuse to build while it is empty. Change it whenever the policy text changes. |
| `hostingProvider` | `"Railway in the United States"` | Where the server and database run, as stated in the privacy policy. |

Have someone at your church read the full privacy policy (`artifacts/privacy-policy/src/App.tsx`, and the in-app copies in `artifacts/prayer-walk/app/legal.tsx` and `artifacts/prayer-walk-ios/PrayerWalk/Views/Legal/LegalView.swift`) against how you will actually use the data. In particular, the store privacy labels declare that name, email and phone may be used for church follow-up; remove that if you won't.

## Prayer content (`content/`)

| File | What it holds |
|---|---|
| `prompts.json` | The prayer prompts shown during a walk: `themes` (order) and `prompts` (`id`, `theme`, `title`, `body`). |
| `guide.json` | The "Prayer Walking Guide" screen: intro, a verse with reference, how the app helps, what to pray, and ways to walk. |
| `passages.json` | The Bible passages list: `themes` and `passages` (`id`, `theme`, `title`, `ref`). |
| `passage-text.json` | The text for each passage id, plus the translation name. Use `\n` for line breaks and `\n\n` between paragraphs. |

Keep ids stable once you launch (optional audio files are named after them). Every passage id in `passages.json` needs text in `passage-text.json`. Run `pnpm run church:apply` after editing.

### Scripture

The default text is the Berean Standard Bible, dedicated to the public domain ([terms](https://berean.bible/terms.htm)). To use another translation, check its license first. Many limit the number of verses an app may include, require exact copyright wording, forbid inclusion in openly licensed (e.g. Apache, MIT or Creative Commons) projects, or forbid processing by AI systems, which rules out AI-generated audio. If a license doesn't allow redistribution, keep that text in a private fork, never a public one.

## Icons and images

- Android/Expo: `artifacts/prayer-walk/assets/images/icon.png` (1024 x 1024, no transparency), `adaptive-icon.png` (1024 x 1024, transparent background, keep the mark inside the middle 66%; the background color comes from `brand.background`), `favicon.png` (256 x 256).
- iPhone: `artifacts/prayer-walk-ios/PrayerWalk/Resources/Assets.xcassets/AppIcon.appiconset/icon-1024.png` (1024 x 1024, **no alpha channel**) and the launch icon in `LaunchIcon.imageset` (240 and 360 px).
- Store screenshots: see the size lists in `artifacts/prayer-walk/APP_STORE_LISTING.md` and `GOOGLE_PLAY_LISTING.md`.

## Optional: read-aloud recordings

Both apps can play a recording of each prompt and passage. None ship by default, and the listen button stays hidden until a recording exists.

- File names: `prompt-<id>.m4a` and `passage-<id>.m4a`, using the ids from `content/`.
- iPhone: put the files in `artifacts/prayer-walk-ios/PrayerWalk/Resources/Audio/` and run `xcodegen generate`.
- Android/Expo: put them in `artifacts/prayer-walk/assets/audio/` and add a line per file to the maps in `artifacts/prayer-walk/lib/recordings.ts` (instructions are in that file).
- Use recordings you have the rights to, and a voice and Bible text whose licenses allow audio (see "Scripture").

## Optional: a campaign

A campaign highlights a prayer zone on the home screen with a progress goal (for example "Pray over downtown this month"). There is no admin screen; add one with SQL. Generate the zone's hexagon ids with the shared hex grid:

```ts
// save as zone.ts and run: pnpm --filter @workspace/api-server exec tsx zone.ts
import { latLngToH3 } from "@workspace/hexgrid";
const [SOUTH, NORTH, WEST, EAST] = [33.74, 33.77, -84.40, -84.37]; // your zone's bounds
const cells = new Set<string>();
for (let lat = SOUTH; lat <= NORTH; lat += 0.0012)
  for (let lng = WEST; lng <= EAST; lng += 0.0014) cells.add(latLngToH3(lat, lng));
console.log(JSON.stringify([...cells]));
```

Then in your database:

```sql
insert into campaigns (id, name, campus_id, zone_h3_cells, goal_pct, active)
values ('downtown-2027', 'Pray Over Downtown', null, '<the JSON array>'::jsonb, 100, true);
-- campus_id null = whole church; a campus id targets one campus and wins over a church-wide one.
-- turn it off later:
update campaigns set active = false where id = 'downtown-2027';
```

Changes show in the apps within 10 minutes.

## Ages

`lib/profile-policy/src/index.ts` sets `MINIMUM_PROFILE_AGE` (13, to add a name or contact details) and `HOST_MINIMUM_AGE` (18). Both apps, the server and the privacy page read them. Lowering 13 has legal consequences (COPPA in the US); talk to someone qualified first.

## Story guidelines

The posting guidelines walkers accept before sharing a story are in the Expo app's `app/share-story.tsx` and the Swift app's `Views/Stories/ShareStoryView.swift`. If you change the wording, raise the version by one in all three places together: `STORY_GUIDELINES_VERSION` in the Expo app's `lib/stories.ts` and the server's `artifacts/api-server/src/lib/stories.ts`, and `guidelinesVersion` in the Swift app's `Services/StoryRules.swift`, so walkers accept the new text.

## Credit (required by the license)

This project is under the Apache License 2.0. Keep the `LICENSE` and `NOTICE` files in your copy, and show the NOTICE attribution wherever your app or site lists open-source credits. You can add your church's own credit below the existing text in `NOTICE`.
