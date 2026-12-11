# Walks, Profile, Register, Onboarding, Legal screens

Owned folders: `Views/Walks`, `Views/Profile`, `Views/Onboarding`, `Views/Legal`.

## Public views (what the app shell uses)

| View                                | Init             | When the shell acts                                                                                                      |
| ----------------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `WalksTabView()`                    | none             | never (self-contained tab)                                                                                               |
| `ProfileTabView(onAccountDeleted:)` | closure          | after Delete Account succeeds and local data is purged: show `RegisterView` (FEATURES 2.1 `replace('/register')`)        |
| `RegisterView(onContinue:)`         | closure          | after Get Started saves (status `registered`) or "Continue without signing in" (status `skipped`): show `OnboardingView` |
| `OnboardingView(onComplete:)`       | closure          | after the campus is saved: show the tabs                                                                                 |
| `LegalView(onClose:)`               | optional closure | present as a page sheet; with no closure it calls `dismiss()`                                                            |

Choice: **closures**, not SessionStore state. The shell owns the root route
(`tabs | register | onboarding`). Views never navigate the root themselves.
Profile and Register present `LegalView` themselves as a `.sheet`, so the shell
does not need a `legal` route.

Root gating the shell must do (FEATURES 2.1): on launch show tabs; once
`GET /users/me` loads with an empty `campusId`, read `prayer-walk-registration-status` (`SessionStore.registrationKey`):
absent -> `RegisterView`, `registered`/`skipped` -> `OnboardingView`. All four
screens are root replacements (no back gesture), so present them by swapping
the root view, not by pushing.

## Data access

Each public view wraps itself in `ScreensBackendReader`, which uses
`@Environment(\.screensBackend)` when set (previews inject
`PreviewScreensBackend.sample(...)`), else `LiveScreensBackend.backend(for:)` built
from the injected `AppServices`. So the shell only needs `.environment(services)`
(Services/README.md); without it the screen shows a red "AppServices missing" line.

`LiveScreensBackend` (`Views/Profile/ScreensBackendLive.swift`) maps onto
SessionStore (profile, campuses, register, contact save, campus, delete),
DataStore (both feeds, stats, coverage stats) and Outbox/WalkStore (outbox rows,
retry, discard). Foreground refetch and post-upload refresh are AppServices' job;
the screens do not repeat them.

## Notes vs FEATURES.md

- Discard Walk / Delete Account modals are `appModal` overlays on the tab
  content, so the tab bar stays visible under the scrim (RN Modal covered it).
- Outbox Discard label and the Onboarding save error use the text-safe
  accent (`Theme.Colors.accentText`, DECISIONS 10), not the fill accent.
- Register ZIP accepts ZIP+4 (DECISIONS 5); a hyphen is inserted after the
  fifth digit so the number pad still works. Profile clears send `null`.
- Stat numbers cap Dynamic Type at `.xxxLarge` (body grows 17 to 23 pt, the nearest
  SwiftUI step to RN's 1.4).
- Community card dates use `WalkFormat.formatCommunityDate` (reads the UTC
  date of the 12:00Z value), so the day is right in every time zone.
