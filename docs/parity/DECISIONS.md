# Swift rebuild decisions

Answers to FEATURES.md section 15 ("copy or fix"). Screen builders follow these.

1. Legal copy vs server feed: fix. Legal and privacy text describe what the server sends today: the calendar date only (in the church's time zone, `church.timeZone` in `church.json`), duration rounded to 5 minutes, no area count. Keep every other sentence the same. Have the church approve the privacy text before launch.
2. Duration per screen: copy as is (active time on Walk and Summary, wall clock in history and stats).
3. Areas count: copy as is.
4. Raw HTTP error on Summary: fix. Show plain text ("We couldn't save this walk. Tap Retry or contact the church.") and keep the raw error in logs only.
5. Register vs Profile validation: fix. Both accept a 5-digit ZIP or ZIP+4, both say "Please enter a 10-digit US phone number." and "Please enter a 5-digit ZIP code.". Clearing a field in Profile sends null.
6. Campaign without campus: fix. Query `/campaigns/active` without campusId when the member has none, so the org-wide campaign shows.
7. Delete with unknown outcome: fix. Persist the uploads-suspended flag until the deletion check resolves.
8. System relaunch: copy (mark the walk interrupted, show the resume card). Do not use significant location change monitoring.
9. Prompts width: use SwiftUI layout, no fixed width.
10. Error text color: fix. Use the text-safe red (`accentText` in `church.json` brand colors) everywhere.
11. Web stub: drop.
12. GPS quality banner: copy as is.
13. Read-aloud: there is no text to speech. A prompt or passage gets a listen button only when a recording for it is bundled (`PrayerWalk/Resources/Audio/README.md`). Playback uses AVAudioSession category `.playback` with mode `.spokenAudio` and `.duckOthers`, so it is heard with the ringer off; deactivate when playback ends.
14. Android paths: drop.

Platform: iOS 17 minimum. SwiftUI, MapKit for SwiftUI, Observation, AVFoundation (optional recordings), CoreLocation. No third-party packages.
