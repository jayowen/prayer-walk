# App Store Connect listing template

Fill-in-the-blank text and answers for App Store Connect. Replace everything in
`[BRACKETS]`, then paste. Work through
[LAUNCH-CHECKLIST.md](./LAUNCH-CHECKLIST.md) first, up to "Fill in App Store
Connect".

Values marked "from church.json" come from `lib/church-config/church.json`.
Keep the listing and that file in step: the bundle ID in App Store Connect must
match the uploaded build exactly.

---

## App Information

| Field                    | Value                                                                  |
| ------------------------ | ---------------------------------------------------------------------- |
| Name (30 max)            | `[APP NAME]` (from church.json `app.name`)                             |
| Subtitle (30 max)        | `[SUBTITLE]`, for example `Cover your city in prayer`                  |
| Bundle ID                | `[BUNDLE ID]` (from church.json `app.iosBundleId`)                     |
| SKU                      | `[ANY UNUSED VALUE]`, for example `yourchurch-prayer-walk-ios`         |
| Primary language         | `[LANGUAGE]`                                                           |
| Primary category         | Lifestyle                                                              |
| Secondary category       | Reference                                                              |
| Version                  | `1.0.0` (from `app.json`)                                              |
| Price                    | Free                                                                   |
| Availability             | `[COUNTRIES]`                                                          |
| Release                  | Manual release after approval                                          |
| Copyright                | `[YEAR] [CHURCH LEGAL NAME]` (Apple adds the © sign)                   |
| Marketing URL (optional) | `[CHURCH WEBSITE]` (from church.json `church.website`)                 |

Use the church's exact legal entity name in the copyright line, the same name
that appears as the seller on the Apple Developer account.

There is no iPad build (`supportsTablet: false`), so no iPad screenshots or
iPad fields are needed.

---

## URLs

The API server serves the privacy and support pages itself.

| Field                         | Value                                          |
| ----------------------------- | ---------------------------------------------- |
| Privacy Policy URL (required) | `https://[API DOMAIN]/privacy/`                |
| Support URL (required)        | `https://[API DOMAIN]/privacy/support/`        |
| Marketing URL (optional)      | `[CHURCH WEBSITE]`                             |

`[API DOMAIN]` is `api.domain` in church.json.

- Open both URLs in a private browser window on the day you submit and check
  the rendered page. The privacy site is a single-page app, so it answers 200
  even for a wrong path.
- Do not use a church website page behind a bot challenge (for example
  Cloudflare) as the support URL; Apple's reviewer may hit the same wall.
- Both pages list `church.privacyEmail` as the contact. Someone must read that
  inbox.

---

## Promotional Text (170 max)

Editable any time without a new build.

```
Walk your street. Pray for the homes you pass. Watch the map fill in as [CHURCH NAME] covers [CITY] block by block.
```

---

## Description (4,000 max)

Check every count and feature against the build you submit. Delete the
read-aloud sentence unless you added recordings (see `lib/recordings.ts`).

```
Prayer Walk turns a walk around your neighborhood into prayer for the people who live there.

Start a walk, put the phone in your pocket, and pray as you go. The app follows your route and shades the ground you cover on a shared map. Over time you can see which streets [CHURCH NAME] has prayed over, and which ones are still waiting.

PROMPTS THAT TELL YOU WHAT TO PRAY
[NUMBER] prayer topics guide you as you move: [LIST THE TOPICS FROM content/prompts.json]. [OPTIONAL, ONLY WITH RECORDINGS: Tap once and the app reads each topic aloud so you can keep your eyes up.] The full Prayer Walking Guide is built in too.

SCRIPTURE THAT WORKS ANYWHERE
[NUMBER] passages are built into the app, including [THREE EXAMPLES FROM content/passages.json]. They open with no signal and no loading, so a dead zone in the neighborhood never stops you.

A MAP THE WHOLE CHURCH FILLS IN
Every finished walk adds to the community coverage map. Your own walks show in one color and everyone else's in another, and you can turn either layer off. Nobody sees your individual route, only the areas the church has covered together.

STORIES
Share what God did on a walk. Church staff read every story before it appears for others.

WALK ALONE OR TAKE A GROUP
Record how many people are praying with you. Good for families, small groups and prayer nights.

YOUR NUMBERS
See miles walked, minutes spent, areas covered, walks finished and your day streak.

BUILT FOR REAL WALKS
Lost signal partway through? The walk is saved on your phone and sent when you are back online. Lock your phone and keep walking. The walk keeps recording until you pause or end it.

PRIVACY
No account, no password and no email required. Tap "Continue without signing in" and everything works. If you do share your details, the church uses them to follow up with you, and you can delete your account and your walks from inside the app at any time. Reflections you write after a walk stay private and never appear anywhere public. Location is recorded only while a walk is running, including while your phone is locked, and it stops when you pause or end the walk. Nothing is sold or shared for advertising.

Prayer Walk is made by [CHURCH NAME] in [CITY, STATE], for anyone who wants to pray for their city on foot.
```

Do not promise campaigns or campus-specific feeds here: they depend on server
data that can change after approval.

---

## Keywords (100 max, comma separated, no spaces)

```
prayerwalk,intercession,neighborhood,church,scripture,devotional,walking,mission,faith,[YOUR CITY]
```

Apple already indexes the name and subtitle, so words in them can be left out
here. Singular words also match plurals.

---

## What's New

Not needed for version 1.0. App Store Connect asks for it only on updates.

---

## Screenshots

Upload six 6.9-inch shots (1320 x 2868) in this order. `scripts/capture-screenshots.sh`
writes them with these names and `scripts/validate-store-screenshots.cjs`
checks size and transparency (steps in [LAUNCH-CHECKLIST.md](./LAUNCH-CHECKLIST.md)).

| #   | File                    | Screen                                                     |
| --- | ----------------------- | ---------------------------------------------------------- |
| 1   | `01-coverage-map.png`   | Map tab over your city with community hexes visible        |
| 2   | `02-active-walk.png`    | Active walk with route, timer, miles and areas             |
| 3   | `03-prayer-prompts.png` | Prayer prompt card                                         |
| 4   | `04-walk-summary.png`   | Walk summary with route and an empty reflection box        |
| 5   | `05-passages.png`       | A passage open in the Passages reader                      |
| 6   | `06-profile.png`        | Profile with all-time stats                                |

Screenshots must show the real app (guideline 2.3.1). No device frames, no
lifestyle photos, no features that do not exist. A map with no hexes, or a
city other than yours, reads as inaccurate: record a few real walks first.

---

## App Review Information

| Field                    | Value                                      |
| ------------------------ | ------------------------------------------ |
| Sign-in required         | No                                         |
| Demo username / password | Leave blank                                |
| Contact first name       | `[REVIEW CONTACT FIRST NAME]`              |
| Contact last name        | `[REVIEW CONTACT LAST NAME]`               |
| Contact phone            | `[REVIEW CONTACT PHONE WITH COUNTRY CODE]` |
| Contact email            | `[MONITORED REVIEW EMAIL]`                 |

### Notes to App Review (4,000 max)

Paste only after your TestFlight test matches what this says.

```
No account or login is needed. On the first screen tap "Continue without signing in", then pick any campus. Every feature works as a guest. [IF YOU HAVE AN ONLINE CAMPUS: If you are outside [CITY], pick the "[ONLINE CAMPUS NAME]" campus.]

LOCATION
The app asks for location only when you tap "Begin Walk" or the Recenter button on the map. It uses When In Use permission only; it never asks for Always. During an active walk, recording continues if the phone is locked (UIBackgroundModes: location, with the blue location indicator shown). To verify: start a walk in the Simulator, choose Features > Location > Freeway Drive, lock the device for a minute, then unlock; the route continues through the locked period. The walk screen tells the user "Your walk keeps recording when your phone is locked," and the permission prompt says the same. Location stops as soon as the walk is paused, ended or discarded, and is never used when no walk is running. If you deny location, the app explains how to turn it on in Settings.

TESTING A WALK
In the Simulator, start a walk, then choose Features > Location > City Run or Freeway Drive. On a device, walk a short distance. The route draws on the map, and the distance and area counters go up. Tap End Walk to see a summary, add an optional private reflection, and tap Save Walk. A walk saved without a connection stays on the phone and uploads when the connection returns.

WHERE TO LOOK ON THE MAP
Walk tracking works anywhere. Community coverage comes from real members' walks. Pan the Map tab to [AREA, CITY] to see shaded hexagons. Your own test walk appears on the map in a different color right after you save it.

STORIES
Stories that walkers share are read by church staff before anyone else sees them. Every story can be reported or its author blocked from the story's menu.

ACCOUNT DELETION
Profile > Delete Account. The server permanently deletes the profile, walks, routes, reflections and stories, and removes the account's walks from the community map counts. Deletion needs a connection; offline, the app shows an error and lets you retry.

CONTENT
The app is published by [CHURCH NAME], a church in [CITY, STATE]. The prayer prompts are written by the church. Scripture is the [TRANSLATION NAME], [LICENSE, e.g. "which is in the public domain"]. It is bundled in the app and credited on the Passages screen and in Privacy & Legal.

Privacy policy: https://[API DOMAIN]/privacy/
Support: https://[API DOMAIN]/privacy/support/
```

Before pasting, open `https://[API DOMAIN]/api/campuses` and confirm every
campus named above is in the list.

---

## App Privacy (nutrition labels)

Answer "Yes, we collect data from this app."

Answer "No" to tracking, on every data type and overall. The app has no
advertising identifier, no ad SDK and no analytics SDK.

For every type below: Linked to the user: **Yes**. Used for tracking: **No**.

| Category     | Data type          | Purposes                                                | Where it comes from                                         |
| ------------ | ------------------ | ------------------------------------------------------- | ----------------------------------------------------------- |
| Contact Info | Name               | App Functionality, Developer's Advertising or Marketing | Optional registration                                       |
| Contact Info | Email Address      | App Functionality, Developer's Advertising or Marketing | Optional registration                                       |
| Contact Info | Phone Number       | App Functionality, Developer's Advertising or Marketing | Optional registration                                       |
| Contact Info | Physical Address   | App Functionality                                       | ZIP code from optional registration                         |
| Location     | Precise Location   | App Functionality                                       | GPS route saved with each walk                              |
| Location     | Coarse Location    | App Functionality                                       | ZIP code from optional registration                         |
| User Content | Other User Content | App Functionality                                       | Private walk reflections and shared stories                 |
| Identifiers  | Device ID          | App Functionality                                       | Random ID the app makes itself                              |
| Other Data   | Other Data Types   | App Functionality                                       | Date of birth from optional registration (13+ / 18+ checks) |

- "Developer's Advertising or Marketing" is on the three contact fields because
  the template assumes the church sends follow-up messages to participants. If
  your church will not, remove that purpose here **and** in the privacy
  manifest in `app.json` (`NSPrivacyCollectedDataTypePurposeDeveloperAdvertising`).
  Do not tick Analytics, Product Personalization or Third-Party Advertising.
- ZIP code is declared twice, as Physical Address and as Coarse Location. That
  covers both ways Apple might classify it.
- The device ID is a random string the app generates. It is not the IDFA or the
  IDFV. Apple still counts it as an identifier.
- Everything else is not collected: health, fitness, financial, contacts,
  photos, browsing history, search history, purchases, usage data,
  diagnostics, crash data, performance data and sensitive info.

These answers must match the `NSPrivacyCollectedDataTypes` list in the privacy
manifest in `app.json` (9 data types, all linked, none used for tracking), the
in-app policy (`app/legal.tsx`) and the web policy
(`artifacts/privacy-policy`).

---

## Age rating

Answer Apple's current questionnaire honestly. The facts to use:

- Walkers can share stories that other walkers read. Staff approve every story
  before it is shown, and anyone can report a story or block its author.
- No messaging, chat or contact between users. Reflections are private, and the
  community map shows only shaded areas.
- No web browser, no gambling, no violence, no mature themes, no ads.
- Prayer prompts may mention illness, addiction and safety in the context of
  prayer. Nothing is graphic.
- Creating a profile (name and contact details) requires a date of birth
  showing the person is 13 or older; hosting a group walk would need 18 or
  older. Walking without a profile has no age check.

Accept whatever rating Apple's answers produce.

---

## Export compliance

`ITSAppUsesNonExemptEncryption` is `false` in `app.json`. The app uses only
standard HTTPS, which is exempt. If App Store Connect asks anyway, answer that
the app uses only exempt encryption.

---

## Content rights

Question: "Does your app contain, show, or access third-party content?"

Answer **Yes**, and confirm you have the rights.

- Scripture is the translation named in church.json `scripture.translation`,
  bundled inside the app (no Bible API). The template ships the Berean Standard
  Bible, which is public domain. A copyrighted translation needs the
  publisher's permission and its notice in `scripture.notice`.
- Read-aloud recordings, if you add any, must be yours or licensed.
- Maps are Apple Maps through the standard iOS map view.
- Prayer prompts and the guide are written by the church (`content/`).

---

## Sign in with Apple

Not required. The app has no third-party or social login. Guests need no
credentials.
