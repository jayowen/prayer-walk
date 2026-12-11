# Google Play listing template

Fill-in-the-blank text and answers for Google Play Console. Replace everything
in `[BRACKETS]`. Values marked "from church.json" come from
`lib/church-config/church.json`. The descriptions match
[APP_STORE_LISTING.md](./APP_STORE_LISTING.md), with iPhone wording changed for
Android.

## App details

| Field             | Value                                                       |
| ----------------- | ----------------------------------------------------------- |
| App name (30 max) | `[APP NAME]` (from church.json `app.name`)                  |
| Package           | `[PACKAGE]` (from church.json `app.androidPackage`)         |
| Default language  | `[LANGUAGE]`                                                |
| App or game       | App                                                         |
| Free or paid      | Free                                                        |
| Category          | Lifestyle                                                   |
| Contact email     | `[EMAIL]` (church.json `church.supportEmail` or `privacyEmail`) |
| Website           | `[CHURCH WEBSITE]` (from church.json `church.website`)      |
| Privacy policy    | `https://[API DOMAIN]/privacy/`                             |
| Countries         | `[COUNTRIES]`                                               |

The package name is permanent once the first build is uploaded. Set it in
church.json before the first `eas build`.

## Short description (80 max)

```
Walk your street, pray for the homes you pass, and watch the map fill in.
```

## Full description (4,000 max)

Check every count and feature against the build you submit. Delete the
read-aloud sentence unless you added recordings (see `lib/recordings.ts`).

```
Prayer Walk turns a walk around your neighborhood into prayer for the people who live there.

Start a walk, put the phone in your pocket, and pray as you go. The app follows your route and shades the ground you cover on a shared map. Over time you can see which streets [CHURCH NAME] has prayed over, and which ones are still waiting.

PROMPTS THAT TELL YOU WHAT TO PRAY
[NUMBER] prayer topics guide you as you move: [LIST THE TOPICS FROM content/prompts.json]. [OPTIONAL, ONLY WITH RECORDINGS: Tap once and the app reads each topic aloud so you can keep your eyes up.] The full Prayer Walking Guide is built in too.

SCRIPTURE THAT WORKS ANYWHERE
[NUMBER] passages are built into the app, including [THREE EXAMPLES]. They open with no signal and no loading, so a dead zone in the neighborhood never stops you.

A MAP THE WHOLE CHURCH FILLS IN
Every finished walk adds to the community coverage map, wherever in the world you are walking. Your own walks show in one color and everyone else's in another, and you can turn either layer off. Nobody sees your individual route, only the areas the church has covered together.

STORIES
Share what God did on a walk. Church staff read every story before it appears for others.

WALK ALONE OR TAKE A GROUP
Record how many people are praying with you. Good for families, small groups and prayer nights.

YOUR NUMBERS
See miles walked, minutes spent, areas covered, walks finished and your day streak.

BUILT FOR REAL WALKS
Lost signal partway through? The walk is saved on your phone and sent when you are back online. Lock your phone and keep walking. The walk keeps recording until you pause or end it, and a notification shows while it does.

PRIVACY
No account, no password and no email required. Tap "Continue without signing in" and everything works. If you do share your details, the church uses them to follow up with you, and you can delete your account and your walks from inside the app at any time. Reflections you write after a walk stay private and never appear anywhere public. Location is recorded only while a walk is running, including while your phone is locked, and it stops when you pause or end the walk. Nothing is sold or shared for advertising.

Prayer Walk is made by [CHURCH NAME] in [CITY, STATE], for anyone who wants to pray for their city on foot.
```

## Graphics

- App icon 512 x 512: export from `assets/images/icon.png` (the template ships
  a neutral placeholder; replace it with your church's artwork first).
- Feature graphic 1024 x 500: needed.
- Phone screenshots: at least 2, taken from the Android build.

## Google Maps key

Android maps need a Google Maps SDK for Android key. Create one in Google Cloud
(restrict it to your package name and the app signing certificate's SHA-1 from
Play Console > App integrity), then store it as the EAS environment variable
`GOOGLE_MAPS_ANDROID_API_KEY`. `app.config.js` reads it at build time. Never
commit it. Without it the Android map is blank.

## App content answers

**Ads:** No ads.

**Target audience:** 13 and over. The app is not designed for children, so the
Families policy does not apply.

**Content rating (IARC):** Category Lifestyle (not reference, news or
educational). No violence, sexual content, profanity, drugs or gambling. Users
can share stories that other users read; staff approve every story first, and
stories can be reported and their authors blocked. No user-to-user chat. Users
share location? No: other users never see a route, only combined map areas.
Digital purchases: none.

**Government app / financial features / health:** No.

**Data safety**

| Question                      | Answer                                                                          |
| ----------------------------- | ------------------------------------------------------------------------------- |
| Collects or shares user data? | Collects. Shares: no.                                                           |
| Encrypted in transit          | Yes (HTTPS only)                                                                |
| Users can request deletion    | Yes. In the app: Profile, Delete Account. Also by email to `[PRIVACY EMAIL]`.   |

Data types collected (none shared, none used for ads):

| Type                                                                                  | Required or optional      | Purposes                                    |
| ------------------------------------------------------------------------------------- | ------------------------- | ------------------------------------------- |
| Location: precise location                                                            | Required to record a walk | App functionality                           |
| Personal info: name                                                                   | Optional                  | App functionality, developer communications |
| Personal info: email address                                                          | Optional                  | App functionality, developer communications |
| Personal info: phone number                                                           | Optional                  | App functionality, developer communications |
| Personal info: address (ZIP code only)                                                | Optional                  | App functionality                           |
| Personal info: other info (date of birth, for the 13+ sign-up and 18+ hosting checks) | Optional                  | App functionality                           |
| Messages / user content: other user-generated content (private reflections, stories)  | Optional                  | App functionality                           |
| Device or other IDs (random app identifier, not the advertising ID)                   | Required                  | App functionality                           |

Drop "developer communications" if your church will not contact people who
register, and change the App Store labels and `app.json` privacy manifest to
match.

Google Maps draws the map on Android. Google acts as a service provider for
that, which Play does not count as sharing.

**Foreground service permission (location):** The app uses a location
foreground service only while a prayer walk is running, so the route keeps
recording when the screen is locked. It stops when the walk is paused or ended.
Play asks for a short video of this: start a walk, lock the phone, show the
notification, unlock, end the walk.

**Background location:** Not requested (`ACCESS_BACKGROUND_LOCATION` is in
`blockedPermissions` in `app.json`).

## Release

1. First upload goes to the Internal testing track (`eas submit -p android`;
   `eas.json` sends it as a draft).
2. Install from the internal track on a real Android phone and do one full walk
   with the screen locked.
3. Promote the same build to Production.

New personal developer accounts must run a closed test with at least 12 testers
for 14 days before Production. An organization account skips that rule.
