# Swift Rebuild: Contracts

The API and data contracts the native SwiftUI app (`artifacts/prayer-walk-ios`) shares with the Expo app (`artifacts/prayer-walk`) and the server (`artifacts/api-server`). Read it before changing either app's networking, storage or hex grid, so the two apps stay in step.

Sources:

- `lib/api-spec/openapi.yaml` (contract), `lib/api-zod/src/generated/api.ts` (the zod schemas the server validates with)
- `lib/api-client-react/src/custom-fetch.ts` (transport behavior)
- `artifacts/api-server/src/app.ts`, `routes/*.ts`, `middlewares/*.ts`, `lib/{validation,route,caps,cache,community}.ts`
- `lib/hexgrid/src/index.ts` (grid)
- `artifacts/prayer-walk/lib/state/walk-store.ts`, `lib/device-id.ts`, `lib/prompts.ts`, `lib/passage-text.ts`, `constants/campuses.ts`, `app/**`

When this doc and the server code disagree, the server code wins.

---

## 1. Transport

### Base URL

| Build                   | Base                                                                       |
| ----------------------- | -------------------------------------------------------------------------- |
| Production / TestFlight | `https://<api.domain>` from `lib/church-config/church.json`               |
| Local API               | `http://localhost:8080` (simulator) or `http://<Mac LAN IP>:8080` (device) |

Both apps read `api.domain` from church.json. The Expo app also accepts an `EXPO_PUBLIC_DOMAIN` override for local development and adds `https://` unless the value already starts with `http` (`app/_layout.tsx`). The Swift app gets it from `API_BASE_URL` in the generated `Config/Church.xcconfig` (Info.plist key `APIBaseURL`), with `ChurchConfig.apiBaseURL` as the fallback. Every path below starts with `/api`. Trailing slashes on the base are stripped.

Release builds must never point at localhost, a LAN IP, `.local`, ngrok or an Expo tunnel host. `scripts/preflight.js` enforces this for the Expo app; `APIConfig.isAllowedForRelease` does it in Swift.

### Headers the client sends

| Header          | When                            | Value                                 |
| --------------- | ------------------------------- | ------------------------------------- |
| `Authorization` | every request                   | `Bearer <deviceId>` (see Identity)    |
| `Content-Type`  | POST and PATCH with a body      | `application/json`                    |
| `Accept`        | not set by the generated client | Optional. `application/json` is fine. |

There are no cookies, API keys or custom device-id headers. The device id travels only as the bearer token.

### Timeout, cache, errors (from `custom-fetch.ts`)

- Timeout is **25 s** (`DEFAULT_REQUEST_TIMEOUT_MS = 25_000`). It covers reading the body too. A timeout or transport failure becomes `NetworkError` with `status = 0`, which retry logic treats as offline.
- Requests use `cache: "no-store"`. Public routes send `Cache-Control: public, max-age=60`, and the platform cache would hand back pre-upload coverage after a save. In Swift, use `URLSessionConfiguration.ephemeral`, or `urlCache = nil` with `requestCachePolicy = .reloadIgnoringLocalCacheData`.
- A non-2xx response throws `ApiError` with `status` and the parsed body. Every error body from this server is `{"message": string}`.
- 204, 205 and 304 responses, and empty bodies, parse as `nil`.
- A UTF-8 BOM at the start of the body is stripped before JSON parsing.
- React Query retries a failed query once (`retry: 1`) and refetches when the app comes back to the foreground. Mutations are not retried. Walk uploads have their own outbox (section 4).

### Server-wide behavior

- Server response headers include `Cache-Control: no-store`, apart from the public reads (`public, max-age=60`) and personal coverage (`private, no-store`). They also include `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`, and in production `Strict-Transport-Security: max-age=31536000`.
- CORS allows requests with no `Origin` header, which is what a native app sends.
- The JSON body limit is **1.5 MB**. Over that, the server returns `413 {"message":"request entity too large"}`.
- Malformed JSON returns `400 {"message":"<body-parser message>"}`.
- An unknown path returns `404 {"message":"Not found"}`.
- An unhandled error returns `500 {"message":"Internal error"}`.
- Zod validation failures return `400 {"message":"Validation error: <details>"}`. Real example: `{"message":"Validation error: Number must be greater than or equal to 1 at \"page\""}`.
- Rate limit headers use the IETF draft-8 format. Real example:
  `ratelimit: "300-in-1min"; r=299; t=60`
  `ratelimit-policy: "300-in-1min"; q=300; w=60; pk=:...:`
  There are no `X-RateLimit-*` headers and no `Retry-After`. A 429 body is `{"message": "..."}`.

### Rate limits (all in memory, per server instance)

| Limiter                          | Window       | Limit            | Key             | Applies to                                                                   |
| -------------------------------- | ------------ | ---------------- | --------------- | ---------------------------------------------------------------------------- |
| global                           | 1 min        | 300              | IP              | everything                                                                   |
| publicRead                       | 1 min        | 120              | IP              | `/coverage`, `/coverage/stats`, `/campaigns/active`, `/walks/community`      |
| authRead                         | 1 min        | 60               | device, else IP | `/users/me` (GET, PATCH, DELETE), `GET /walks`, `/walks/stats`, `/walks/:id` |
| walkSubmit                       | 15 min       | 20               | device, else IP | `POST /walks`                                                                |
| walkSubmitIp                     | 15 min       | 300              | IP              | `POST /walks`                                                                |
| daily walk cap (Postgres)        | rolling 24 h | 30 walks         | device          | `POST /walks` returns 429                                                    |
| daily public cell cap (Postgres) | rolling 24 h | 300 public cells | device          | silent. Extra cells stay personal.                                           |

Limiter 429 messages:

- `"Too many requests, please slow down."`
- `"Walk submission rate limit reached. Please try again later."`
- Daily cap: `"Daily limit of 30 walks reached. It will upload later."`

---

## 2. Identity (anonymous device id)

- The format the server accepts is `^[A-Za-z0-9_-]{8,128}$` (`middlewares/device-auth.ts`). A token that does not match is ignored, and the request is treated as anonymous with no error.
- The RN app mints `"dev_" + Crypto.randomUUID()`. The UUID part is lowercase v4, for example `dev_3f6c1a0e-8b4d-4c7e-9a51-2d9e0b7f4c11`. Ids made from base36 random strings also match the format and are valid.
- Routes behind `requireDevice` return `401 {"message":"Missing device identity"}` when there is no valid token.
- Saving a profile or a walk creates the account on first use. `GET /users/me` never creates a row.
- The device id is the only credential. Treat it as a secret and never log it.

### Where each app keeps the id

Both apps store the id in the iOS Keychain in the shape expo-secure-store 15.0.8 writes:

| Attribute             | Value                                                                        |
| --------------------- | ---------------------------------------------------------------------------- |
| `kSecClass`           | `kSecClassGenericPassword`                                                   |
| `kSecAttrService`     | `"app:no-auth"` (written). Reads also try `"app:auth"`, then `"app"`.        |
| `kSecAttrAccount`     | **`Data("prayer-walk-device-id".utf8)`**, stored as Data, not as a String    |
| `kSecAttrGeneric`     | `Data("prayer-walk-device-id".utf8)`                                         |
| `kSecAttrAccessible`  | `kSecAttrAccessibleAfterFirstUnlock` (not ThisDeviceOnly)                    |
| `kSecAttrAccessGroup` | none (the default app group)                                                 |
| value                 | UTF-8 bytes of the id                                                        |

Read order in Swift (`SecureStoreKeychain`): service `app:no-auth`, then `app:auth`, then `app`. If nothing is found, use the plain fallback copy (UserDefaults, written only when a Keychain write failed), else mint `"dev_" + UUID().uuidString.lowercased()` and write it with the attributes above.

Because the shape and key match, a Swift build that replaces an Expo build under the same bundle id keeps the member's id (walks and profile stay). Other local data (unsent walks, drafts) is not carried over between the two apps. After the user deletes their account, clear the Keychain item and mint a fresh id on next use.

---

## 3. Endpoints

All JSON. "Date-time" means ISO 8601 UTC with milliseconds as the server writes it, `2026-10-08T14:03:12.000Z` (JS `toISOString`). Parse with `ISO8601DateFormatter` using `[.withInternetDateTime, .withFractionalSeconds]`, and fall back to a formatter without fractional seconds. For requests, send the same format.

The app uses every endpoint below except `GET /healthz` and `GET /walks/{id}`. Those two are listed for completeness.

### 3.1 `GET /api/healthz` (not used by the app)

- 200: `{"status":"ok"}`
- 503: `{"status":"unavailable","message":"Database unavailable"}`

### 3.2 `GET /api/campuses`

- No auth needed. No limiter beyond global.
- 200: an array of `{id: string, name: string}`, sorted by name. The `unassigned` sentinel is excluded.
- 500: `{"message":"Internal error"}`

Example with the template's church.json (the server seeds campuses from it):

```json
[
  { "id": "main", "name": "Main Campus" },
  { "id": "online", "name": "Online" }
]
```

Campus ids are lowercase slugs matching `^[a-z0-9-]{1,64}$`. Anything else is rejected as `"Unknown campusId"`.

### 3.3 `GET /api/users/me`

- Auth required (401 without it). Limiter: authRead.
- 200: `UserProfile`. A device with no saved row gets an all-null profile.

```json
{
  "id": "dev_3f6c1a0e-8b4d-4c7e-9a51-2d9e0b7f4c11",
  "name": null,
  "campusId": null,
  "email": null,
  "phoneNumber": null,
  "zipCode": null
}
```

`UserProfile`: `id: string` (required, the device id). `name`, `campusId`, `email`, `phoneNumber`, `zipCode`: `string | null`.

### 3.4 `PATCH /api/users/me`

- Auth required. Limiter: authRead. Creates the row on first use (upsert).
- Request `UserProfileUpdate`. Every field is optional and nullable. Unknown keys are stripped.

| Field         | Type           | Rules                                                                                  |
| ------------- | -------------- | -------------------------------------------------------------------------------------- |
| `name`        | string \| null | max 120                                                                                |
| `campusId`    | string \| null | must exist. `""` is stored as null.                                                    |
| `email`       | string \| null | max 254. When non-empty after trim: `^[^\s@]+@[^\s@]+\.[^\s@]+$`                       |
| `phoneNumber` | string \| null | max 32. When non-empty after trim: only `0-9 + - ( ) .` and space, with 7 to 20 digits |
| `zipCode`     | string \| null | max 10                                                                                 |

An empty string or null clears a field. The server does not trim stored values, so the client trims before sending.

How the app calls it:

```json
{ "campusId": "main" }
```

```json
{
  "name": "Jane Doe",
  "email": "jane@example.com",
  "phoneNumber": "(555) 555-1234",
  "zipCode": "32204"
}
```

The phone number is formatted `(XXX) XXX-XXXX` client-side. The profile screen sends `""` for a cleared phone.

- 200: the updated `UserProfile`. An empty body `{}` returns the current profile, or an empty one.
- 400 messages:
  - `"Validation error: ..."`
  - `"email is not a valid email address"`
  - `"phoneNumber is not a valid phone number"`
  - `"Unknown campusId"`
- 401, 429, 500 as usual.

### 3.5 `DELETE /api/users/me`

- Auth required. Limiter: authRead.
- 204 with no body. This deletes the user, every walk, every walk cell, and subtracts their public contributions from `covered_cells`.
- 500: `{"message":"Internal error"}`

Client flow (`app/(tabs)/profile.tsx`, `lib/account-deletion.ts`):

1. Pause outbox uploads.
2. Send DELETE.
3. On success, clear local data and the device id.
4. On failure or timeout, call `GET /users/me`. If every profile field is null or blank, or the status is 404/410, treat the account as deleted. If profile details come back, the account still exists, so resume uploads. If the network is down, keep uploads paused.

### 3.6 `POST /api/walks`

This is the walk upload, idempotent on `(deviceId, clientWalkId)`. Full payload rules are in section 4.

- Auth required. Limiters: walkSubmitIp, then walkSubmit, then requireDevice.
- Request `WalkInput`:

| Field           | Type             | Required       | Rules                                                                            |
| --------------- | ---------------- | -------------- | -------------------------------------------------------------------------------- |
| `clientWalkId`  | string           | yes            | 1 to 80 chars, `^[A-Za-z0-9_-]+$`                                                |
| `routeJson`     | string           | yes            | at most 1,000,000 chars. A JSON-encoded array of at most 5001 points.            |
| `h3Cells`       | string[]         | no             | **Ignored.** At most 5000 items, each `^h2_(-?\d+)_(-?\d+)$`. Swift can omit it. |
| `distanceMiles` | number           | yes            | 0 to 50, and at most `routeMiles * 2 + 0.1`                                      |
| `partySize`     | number           | no (default 1) | whole number, 1 to 100                                                           |
| `campusId`      | string \| null   | no             | must exist. `""` and null mean none.                                             |
| `neighborhood`  | string \| null   | no             | max 200                                                                          |
| `reflection`    | string \| null   | no             | max 5000                                                                         |
| `startedAt`     | date-time string | yes            | parsed with JS `new Date(...)`                                                   |
| `endedAt`       | date-time string | yes            | see the bounds below                                                             |

Time bounds (`lib/validation.ts`):

- `endedAt` may be up to 5 minutes before `startedAt`. In that case the server clamps it to `startedAt`.
- `endedAt` may be at most 2 hours ahead of server time.
- The duration may be at most 7 days.

Cell bound: the number of distinct cells computed from the route must be at most `min(5000, ceil(distanceMiles * 40) + 100)`.

- **201**: a `Walk`. The same code is returned for a new walk and for an existing walk with that `clientWalkId`. On a duplicate, the stored walk comes back unchanged. A changed reflection or other field in the retry is **not** applied.

```json
{
  "id": "7f273f96-95ad-4eec-ad24-9fa9765db532",
  "clientWalkId": "mgi0x3k2a8f3k1q9z",
  "distanceMiles": 0.0237,
  "partySize": 1,
  "campusId": "main",
  "neighborhood": null,
  "reflection": "Prayed for the families on our street.",
  "cellCount": 1,
  "startedAt": "2026-10-08T14:03:12.000Z",
  "endedAt": "2026-10-08T14:25:40.000Z"
}
```

`Walk`:

- `id: string` (a server UUID)
- `clientWalkId: string`
- `distanceMiles: number`
- `partySize: number`
- `campusId: string | null`. If the request had no campus, the server fills in the user's profile campus.
- `neighborhood`, `reflection`: `string | null`
- `cellCount: number` (distinct personal cells)
- `startedAt`, `endedAt`: date-time

Errors:

- 400 `"Validation error: ..."`
- 400 `"routeJson must be valid JSON"`
- 400 `"routeJson must be an array of points"`
- 400 `"routeJson must have at most 5001 points"`
- 400 `"routeJson points must have a valid lat and lng"`
- 400 `"distanceMiles is far longer than the route"`
- 400 `"clientWalkId must be 1-100 letters, digits, '_' or '-'"`
- 400 `"distanceMiles must be between 0 and 50"`
- 400 `"partySize must be a whole number from 1 to 100"`
- 400 `"startedAt and endedAt must be valid dates"`
- 400 `"endedAt must not be before startedAt"`
- 400 `"endedAt is in the future"`
- 400 `"Walk duration is too long"`
- 400 `"Too many cells for the walk distance"`
- 400 `"Unknown campusId"`
- 401 `"Missing device identity"`
- 413 (body over 1.5 MB)
- 429: a limiter message, or `"Daily limit of 30 walks reached. It will upload later."`
- 500 `"Internal error"`

Every validation runs **after** the idempotency check, so a retry of a walk that is already stored always gets 201.

### 3.7 `GET /api/walks?page=&limit=`

- Auth required. Limiter: authRead.
- Query: `page` is a whole number from 1 to 10000 (default 1). `limit` is a whole number from 1 to 100 (default 20). The app uses `limit=20` with infinite scroll.
- 200: `WalkPage`, newest `startedAt` first. `totalPages` is at least 1.

```json
{
  "walks": [
    {
      "id": "7f273f96-95ad-4eec-ad24-9fa9765db532",
      "clientWalkId": "mgi0x3k2a8f3k1q9z",
      "distanceMiles": 0.0237,
      "partySize": 1,
      "campusId": "main",
      "neighborhood": null,
      "reflection": "Prayed for the families on our street.",
      "cellCount": 1,
      "startedAt": "2026-10-08T14:03:12.000Z",
      "endedAt": "2026-10-08T14:25:40.000Z"
    }
  ],
  "page": 1,
  "totalPages": 1,
  "total": 1
}
```

- 400 messages: `"Validation error: ..."`, `"page and limit must be whole numbers"`, `"page is too large"`.

### 3.8 `GET /api/walks/stats?tzOffsetMinutes=`

- Auth required. Limiter: authRead.
- `tzOffsetMinutes` ranges from -840 to 840 (default 0). The sign is minutes **east** of UTC: the app sends `-new Date().getTimezoneOffset()`, so US Eastern Daylight Time sends `-240`. Swift: `TimeZone.current.secondsFromGMT() / 60`.
- 200 `WalkStats`. `totalMiles` is rounded to 2 decimals. `totalMinutes` is an integer of wall-clock time, pauses included. `totalCells` counts distinct personal cells. `currentStreak` counts consecutive local days ending today or yesterday.

```json
{
  "totalWalks": 12,
  "totalMiles": 14.37,
  "totalMinutes": 412,
  "totalCells": 96,
  "currentStreak": 3
}
```

### 3.9 `GET /api/walks/community?page=&limit=`

- No auth. Limiter: publicRead. Served from a snapshot that refreshes on fixed 10-minute boundaries. `Cache-Control: public, max-age=60`.
- Query is the same as 3.7, but `page` above 10000 or a fraction returns `400 "page must be a whole number from 1 to 10000"`.
- 200 `CommunityWalkPage`, ordered by `startedAt` desc, then `id` desc. Routes, reflections, neighborhoods and cell counts are never sent.
  - `startedAt` is the walk's calendar date in the church's time zone (`CHURCH_TIME_ZONE`, `artifacts/api-server/src/lib/church.ts`), sent as `12:00:00.000Z` on that date. Show it as a date only.
  - `endedAt` is `startedAt` plus the duration rounded to 5 minutes.
  - `cellCount` is optional in the schema and no longer sent.

Example:

```json
{
  "walks": [
    {
      "id": "7f273f96-95ad-4eec-ad24-9fa9765db532",
      "distanceMiles": 0.1342,
      "partySize": 1,
      "campusId": "main",
      "campusName": "Main Campus",
      "startedAt": "2026-10-08T12:00:00.000Z",
      "endedAt": "2026-10-08T12:00:00.000Z"
    }
  ],
  "page": 1,
  "totalPages": 1,
  "total": 1
}
```

### 3.10 `GET /api/walks/{id}` (not used by the app)

- Auth required. Limiter: authRead. Returns the caller's own walk only.
- 200 `WalkDetail`: the `Walk` fields plus `routeJson: string` and `h3Cells: string[]` (personal cells).
- 404: `{"message":"Walk not found"}`

### 3.11 `GET /api/coverage?personal=&campusId=`

- Limiter: publicRead.
- `personal`: only the literal `true` or `1` counts as personal. **`personal=false` is community.** For community, leave the parameter out, as the app does.
- **Community** (`useGetCoverage({})`): no auth needed, snapshot cache, `Cache-Control: public, max-age=60`. Returns cells summed across campuses. The optional `campusId` filter is validated (400 `"Unknown campusId"`), but the app never sends it.
- **Personal** (`?personal=true`): uses the bearer token. Without a valid token the response is `[]`, not 401. `Cache-Control: private, no-store`. Never cached server-side. Includes trimmed and over-cap cells.
- 200: an array of `{h3Index: string, walkCount: number}`. Order is not guaranteed.

```json
[{ "h3Index": "h2_-29898_25043", "walkCount": 1 }]
```

### 3.12 `GET /api/coverage/stats?campusId=`

- No auth. Limiter: publicRead. Snapshot cache. The app calls it with no `campusId`.
- 200 `CoverageStats`. `totalMiles` is rounded to 2 decimals.

```json
{ "totalCells": 1, "totalWalks": 1, "totalMiles": 0.13, "totalWalkers": 1 }
```

### 3.13 `GET /api/campaigns/active?campusId=`

- No auth. Limiter: publicRead. Snapshot cache.
- The app calls it only when the user has a campus (`enabled: !!campusId`), passing that campus.
- A campus-specific active campaign wins over an org-wide one (`campusId: null`).
- 200 `ActiveCampaign`. `progressPct` is 0 to 100 with one decimal, computed as `coveredCount / targetCount`. `zoneH3Cells` are the campaign's cell ids.

```json
{
  "hasCampaign": true,
  "id": "pray-for-our-city",
  "name": "Pray for Our City",
  "goalPct": 100,
  "campusId": null,
  "progressPct": 0.3,
  "coveredCount": 1,
  "targetCount": 300,
  "zoneH3Cells": ["h2_-31126_27688", "h2_-31125_27688", "h2_-31124_27687"]
}
```

(The array is truncated here.) When there is no campaign:

```json
{
  "hasCampaign": false,
  "id": null,
  "name": null,
  "goalPct": null,
  "campusId": null,
  "progressPct": 0,
  "coveredCount": 0,
  "targetCount": 0,
  "zoneH3Cells": []
}
```

### 3.14 Refresh after upload

After one or more walks upload, the app invalidates these queries, so the Swift app should refetch them:

- my walks
- walk stats
- both coverage layers
- coverage stats
- community feed
- active campaign

Public data can still look unchanged for up to 10 minutes because of the snapshot.

### 3.15 Swift Codable sketch

```swift
struct APIError: Decodable, Error { let message: String }
struct Campus: Codable, Identifiable { let id: String; let name: String }
struct UserProfile: Codable { let id: String; let name, campusId, email, phoneNumber, zipCode: String? }
struct UserProfileUpdate: Encodable { var name, campusId, email, phoneNumber, zipCode: String? } // encode only keys you set
struct WalkInput: Encodable {
  let clientWalkId: String; let routeJson: String; let distanceMiles: Double; let partySize: Int
  let campusId: String?; let neighborhood: String?; let reflection: String?
  let startedAt: String; let endedAt: String
}
struct Walk: Codable, Identifiable {
  let id, clientWalkId: String; let distanceMiles: Double; let partySize: Int
  let campusId, neighborhood, reflection: String?; let cellCount: Int; let startedAt, endedAt: String
}
struct WalkPage: Codable { let walks: [Walk]; let page, totalPages, total: Int }
struct CommunityWalk: Codable, Identifiable {
  let id: String; let distanceMiles: Double; let partySize: Int
  let campusId, campusName: String?; let cellCount: Int?; let startedAt, endedAt: String
}
struct CommunityWalkPage: Codable { let walks: [CommunityWalk]; let page, totalPages, total: Int }
struct WalkStats: Codable { let totalWalks: Int; let totalMiles: Double; let totalMinutes, totalCells, currentStreak: Int }
struct CoverageCell: Codable { let h3Index: String; let walkCount: Int }
struct CoverageStats: Codable { let totalCells, totalWalks: Int; let totalMiles: Double; let totalWalkers: Int }
struct ActiveCampaign: Codable {
  let hasCampaign: Bool; let id, name: String?; let goalPct: Double?; let campusId: String?
  let progressPct: Double; let coveredCount, targetCount: Int; let zoneH3Cells: [String]
}
```

Notes:

- `PATCH` treats "key absent" (leave unchanged) differently from `null` (clear). Encode only the keys you mean to change, and send `null` or `""` explicitly to clear.
- Integer-valued fields arrive as JSON numbers without a decimal point, so `Int` decodes safely.

---

## 4. Walk upload payload and idempotency

### 4.1 How the RN app builds it (`walk-store.ts` `buildPayload`)

```ts
{
  clientWalkId: s.walkId ?? makeId(),          // minted once at startWalk
  routeJson: JSON.stringify(routePoints),      // decimated (below)
  h3Cells: s.h3Cells.slice(0, 5000),           // ignored by server
  distanceMiles: Math.round(metersToMiles(s.distanceMeters) * 10000) / 10000,
  partySize: s.partySize,                      // 1...100, integer
  campusId: extras.campusId ?? null,
  neighborhood: extras.neighborhood ?? null,
  reflection: extras.reflection ?? null,
  startedAt: new Date(startedAt).toISOString(),
  endedAt: new Date(resolveEndedAt(s, now)).toISOString(),
}
```

- **`clientWalkId`**: RN uses `Date.now().toString(36) + Math.random().toString(36).slice(2, 11)` (about 17 base36 chars). It is minted at **Start Walk** and persisted with the walk, so every save or retry of that walk uses the same id. Swift may use `UUID().uuidString`, which is 36 chars with hyphens and allowed. Any value of 1 to 80 chars matching `[A-Za-z0-9_-]` works. Never mint a new id on retry.
- **`routeJson`**: a **string** that holds a JSON array. It is not a nested array. Each point is:
  - `lat: number` (required, -90 to 90, finite)
  - `lng: number` (required, -180 to 180, finite)
  - `timestamp?: number` (epoch **milliseconds**, the location fix time)
  - `accuracy?: number` (horizontal accuracy in meters, left out when unknown)

  The server ignores everything except lat and lng. An empty array `"[]"` is valid, for a walk ended before any fix. Points are the accepted fixes in order. A confirmed GPS jump appends the anchor point and then the new fix. Segment breaks (pause and resume, jumps) are **not** encoded.

- **Decimation**: if there are more than 5000 points, keep every `step`-th point with `step = ceil(n / 5000)`, plus the last point. That can give 5001, which the server allows. Then, while the JSON is longer than 1,000,000 chars and there are more than 2 points, keep the even indexes plus the last point.
- **`distanceMiles`**: the sum of credited steps only (see the GPS filter in the repo `CLAUDE.md`), with miles = meters / 1609.344, rounded to 4 decimals. App haversine uses an Earth radius of 6,371,000 m. The server check uses 6,371,008.8 m, a difference too small to matter.
- **`startedAt`**: the time Start Walk was tapped.
- **`endedAt`**: the time End Walk was tapped. Older builds used the last fix. Clamped to `max(min(startedAt, now), min(raw, now))`. Both are wall-clock times that include pauses.
- **`campusId`**: chosen on the summary screen, defaulting to the profile campus. If it is null, the server uses the profile campus.
- **`reflection`**: free text, at most 5000 chars. The draft is saved locally as it is typed.
- **`neighborhood`**: in the contract, but the current app always sends `null`.

### 4.2 Copy-pasteable request

```bash
curl -s -X POST https://<api.domain>/api/walks \
  -H 'Authorization: Bearer dev_3f6c1a0e-8b4d-4c7e-9a51-2d9e0b7f4c11' \
  -H 'Content-Type: application/json' \
  -d @walk.json
```

`walk.json`:

```json
{
  "clientWalkId": "mgi0x3k2a8f3k1q9z",
  "routeJson": "[{\"lat\":39.09852,\"lng\":-94.57878,\"timestamp\":1791468192000,\"accuracy\":6.2},{\"lat\":39.09864,\"lng\":-94.5789,\"timestamp\":1791468197000,\"accuracy\":5.1},{\"lat\":39.09892,\"lng\":-94.57915,\"timestamp\":1791468206000,\"accuracy\":4.8}]",
  "distanceMiles": 0.034,
  "partySize": 1,
  "campusId": "main",
  "neighborhood": null,
  "reflection": "Prayed for the families on our street.",
  "startedAt": "2026-10-08T14:03:12.000Z",
  "endedAt": "2026-10-08T14:25:40.000Z"
}
```

With the example reference latitude (39.1) all three points fall in cell `h2_-31126_27688`, so the response has `cellCount: 1`. This walk is shorter than 400 m, so it publishes nothing to the community map. Do not run this against production with a real device id; the server smoke test (`artifacts/api-server/scripts/smoke-test.sh`) uses its own throwaway account.

### 4.3 What the server does with it

The full logic is in `lib/route.ts`. It runs in this order:

1. Idempotency lookup on `(deviceId, clientWalkId)`. If a walk is found, return 201 with it.
2. Parse the route.
3. Run the distance and bounds checks.
4. Compute personal cells: `latLngToH3` for each point, deduplicated, in order. The server never fills cells between points.
5. Choose public cells. A cell is withheld if any point in it is within 200 m of the start or end, measured along the route or in a straight line. Points outside the service-area box in `lib/route.ts` are left out of the public map. The per-device cap of 300 public cells per 24 h applies last.
6. Write everything in one transaction. A concurrent duplicate (Postgres 23505) also returns the existing walk with 201.

### 4.4 Outbox and retry contract (keep this in Swift)

- Write the walk to durable local storage **before** the first upload attempt. A kill right after Save must not lose it.
- Upload items one at a time.
- **Permanent failure: 400, 413, 422.** Keep the item on the device, show it as failed, and retry only when the user taps Retry. The user can edit the reflection first.
- **Transient: status 0 (network or timeout), 408, 429, 5xx.** Use exponential backoff of `min(30 s * 2^(attempts-1), 30 min)`.
- **Other 4xx (for example 401):** retry quietly every 30 minutes.
- When the network comes back or the app returns to the foreground, items whose last failure was status 0 become due right away.
- Because of idempotency, sending the same `clientWalkId` again is always safe. A retry with an edited reflection only takes effect if the first attempt never reached the server. If the server already stored the walk, the stored copy wins.

---

## 5. Hex grid (`lib/hexgrid/src/index.ts`)

### 5.1 Algorithm

This is a custom grid, **not** Uber H3. The cell ids look like `h2_<q>_<r>`. It uses flat-top hexagons with axial coordinates (q, r), in spherical Web Mercator space.

Constants:

| Name                 | Value                                                         |
| -------------------- | ------------------------------------------------------------- |
| `HEX_EDGE_METERS`    | `175`                                                         |
| `REFERENCE_LATITUDE` | `map.referenceLatitude` from church.json (example: `39.1`)    |
| `EARTH_RADIUS_M`     | `6378137` (Web Mercator sphere, not 6371008.8)                |
| `LAT_CLAMP`          | `85.05112878`                                                 |
| `EDGE_MERC`          | `175 / cos(REFERENCE_LATITUDE * PI / 180)`; `225.5019782405793` at 39.1 (JS print) |

`EDGE_MERC` is both the hex circumradius and the edge length, in mercator meters. The grid measures 175 m per edge on the ground at the reference latitude only. It is not equal-area.

Projection, with `cl = clamp(lat, -85.05112878, 85.05112878)`:

```
x = 6378137 * (lng * PI / 180)
y = 6378137 * ln(tan(PI/4 + (cl * PI / 180) / 2))
```

Unprojection:

```
lng = ((x / 6378137) * 180) / PI
lat = ((2 * atan(exp(y / 6378137)) - PI/2) * 180) / PI
```

Lat/lng to cell:

```
qf = ((2/3) * x) / EDGE_MERC
rf = ((-1/3) * x + (sqrt(3)/3) * y) / EDGE_MERC
(q, r) = cubeRound(qf, rf)
id = "h2_" + q + "_" + r
```

Cube rounding:

```
sf = -qf - rf
q = jsRound(qf); r = jsRound(rf); s = jsRound(sf)
dq = |q - qf|; dr = |r - rf|; ds = |s - sf|
if dq > dr && dq > ds { q = -r - s }
else if dr > ds { r = -q - s }
```

Use strict `>` comparisons, as written. Ties fall through to the next branch, or to no change.

Cell to center: `x = EDGE_MERC * 1.5 * q`, `y = EDGE_MERC * sqrt(3) * (r + q/2)`, then unproject.

Cell to corners: six vertices for `i = 0...5`. With `a = (PI/180) * (60*i)`, each corner is `unproject(cx + EDGE_MERC*cos(a), cy + EDGE_MERC*sin(a))`. Corner 0 is due east of the center, and the order is counter-clockwise in mercator space (E, NE, NW, W, SW, SE). The polygon is not closed, so the first point is not repeated.

Id parsing: the regex is `^h2_(-?\d+)_(-?\d+)$`, with ASCII digits only and no `+` sign. A string that does not match gives `[]` for corners and `null` for the center. Printing is a plain base-10 integer, and negative zero prints as `0`.

### 5.2 Traps for the Swift port

1. **Rounding.** JS `Math.round` rounds halves toward +infinity, so `Math.round(-0.5) == -0` and `Math.round(-2.5) == -2`. Swift `.rounded()` rounds halves away from zero and gives `-1` and `-3`. Every point west of the prime meridian has negative q, so this matters. Use:

   ```swift
   func jsRound(_ x: Double) -> Double { let f = x.rounded(.down); return (x - f >= 0.5) ? f + 1 : f }
   ```

   `x - floor(x)` is exact for these sizes, so this matches `Math.round` bit for bit, including `0.49999999999999994`.

2. Keep the **operation order** exactly as written. For example, compute `((2/3) * x) / EDGE_MERC`, not `x * 2 / (3 * EDGE_MERC)`. Compute `sqrt(3)/3` separately from `sqrt(3)`. Reordering changes the last bits and can flip a cell exactly on a boundary.
3. Convert to `Int` only after `cubeRound`. `Int(-0.0)` is `0`, which matches JS printing `-0` as `"0"`.
4. Parse ids with the regex, not `Int(String)`. Swift `Int("+1")` succeeds, but JS rejects that id.
5. Corner and center coordinates come from libm `log/tan/atan/exp/cos/sin`. Darwin libm and V8 can differ by about 1 ulp. **Compare corners with a tolerance of 1e-12 degrees**, not byte for byte. Cell ids must match exactly.

### 5.3 Verified Swift reference port

This is the shape of `PrayerWalk/Services/HexGrid.swift` (which also takes an optional `edge` argument so tests can pin a reference latitude). When it was first written it was checked against 22,000 points generated by the TS code (20,000 in one metro area plus 2,000 worldwide) with 0 cell id mismatches and a largest corner difference of 2.8e-14 degrees. Rerun that check if you change either implementation (script at the end of 5.5).

```swift
import Foundation

enum HexGrid {
    static let hexEdgeMeters = 175.0
    static let referenceLatitude = ChurchConfig.referenceLatitude // must match the server
    static let earthRadius = 6378137.0
    static let maxLat = 85.05112878
    static let edgeMerc = hexEdgeMeters / cos((referenceLatitude * Double.pi) / 180)
    private static let idRegex = try! NSRegularExpression(pattern: "^h2_(-?[0-9]+)_(-?[0-9]+)$")

    static func jsRound(_ x: Double) -> Double {
        let f = x.rounded(.down)
        return (x - f >= 0.5) ? f + 1 : f
    }

    static func project(_ lat: Double, _ lng: Double) -> (x: Double, y: Double) {
        let cl = max(-maxLat, min(maxLat, lat))
        let x = earthRadius * ((lng * Double.pi) / 180)
        let y = earthRadius * log(tan(Double.pi / 4 + ((cl * Double.pi) / 180) / 2))
        return (x, y)
    }

    static func unproject(_ x: Double, _ y: Double) -> (lat: Double, lng: Double) {
        let lng = ((x / earthRadius) * 180) / Double.pi
        let lat = ((2 * atan(exp(y / earthRadius)) - Double.pi / 2) * 180) / Double.pi
        return (lat, lng)
    }

    static func axialToMerc(_ q: Int, _ r: Int) -> (x: Double, y: Double) {
        let qd = Double(q), rd = Double(r)
        return (edgeMerc * 1.5 * qd, edgeMerc * 3.0.squareRoot() * (rd + qd / 2))
    }

    static func cubeRound(_ qf: Double, _ rf: Double) -> (q: Int, r: Int) {
        let sf = -qf - rf
        var q = jsRound(qf), r = jsRound(rf)
        let s = jsRound(sf)
        let dq = abs(q - qf), dr = abs(r - rf), ds = abs(s - sf)
        if dq > dr && dq > ds { q = -r - s } else if dr > ds { r = -q - s }
        return (Int(q), Int(r))
    }

    static func cellId(lat: Double, lng: Double) -> String {
        let p = project(lat, lng)
        let qf = ((2.0 / 3.0) * p.x) / edgeMerc
        let rf = ((-1.0 / 3.0) * p.x + (3.0.squareRoot() / 3.0) * p.y) / edgeMerc
        let c = cubeRound(qf, rf)
        return "h2_\(c.q)_\(c.r)"
    }

    static func parse(_ id: String) -> (q: Int, r: Int)? {
        let ns = id as NSString
        guard let m = idRegex.firstMatch(in: id, range: NSRange(location: 0, length: ns.length)),
              let q = Int(ns.substring(with: m.range(at: 1))),
              let r = Int(ns.substring(with: m.range(at: 2))) else { return nil }
        return (q, r)
    }

    /// 6 corners, E then counter-clockwise; empty for an invalid id.
    static func corners(_ id: String) -> [(lat: Double, lng: Double)] {
        guard let (q, r) = parse(id) else { return [] }
        let c = axialToMerc(q, r)
        return (0..<6).map { i in
            let a = (Double.pi / 180) * Double(60 * i)
            return unproject(c.x + edgeMerc * cos(a), c.y + edgeMerc * sin(a))
        }
    }

    static func center(_ id: String) -> (lat: Double, lng: Double)? {
        guard let (q, r) = parse(id) else { return nil }
        let c = axialToMerc(q, r)
        return unproject(c.x, c.y)
    }
}
```

`Double.pi` equals JS `Math.PI` (3.141592653589793), and `3.0.squareRoot()` equals `Math.sqrt(3)` (1.7320508075688772).

### 5.4 Test vectors: lat/lng to cell id (run through the TS code)

These vectors use a reference latitude of **39.1** (the example church.json). With another `map.referenceLatitude` every id except the origin rows changes, so `PrayerWalkTests/HexGridTests.swift` passes an explicit `edge: HexGrid.edgeMercFor(referenceLatitude: 39.1)`. To regenerate them for another latitude, run the TS functions with your value.

| Name | lat | lng | cell id |
| --- | --- | --- | --- |
| origin | 0 | 0 | `h2_0_0` |
| equator-east | 0.001 | 0.0024 | `h2_1_0` |
| example-center | 39.0997 | -94.5786 | `h2_-31126_27688` |
| example-west | 39.11 | -94.6 | `h2_-31133_27696` |
| example-south | 38.9 | -94.4 | `h2_-31067_27586` |
| new-york | 40.7128 | -74.006 | `h2_-24356_24903` |
| sydney | -33.8688 | 151.2093 | `h2_49763_-35151` |
| london | 51.5074 | -0.1278 | `h2_-42_17204` |
| near pole (clamped) | 89.9 | 10 | `h2_3291_49656` |

Intermediate values to debug a mismatch (from TS):

| lat | lng | x | y | qf | rf | cell |
| --- | --- | --- | --- | --- | --- | --- |
| 39 | -94.7 | -10541955.778123006 | 4721671.572580107 | -31165.892971682948 | 27671.791003851875 | `h2_-31166_27672` |
| 39.0213 | -94.6629 | -10537825.825014576 | 4724723.0742260795 | -31153.683313507136 | 27673.498901332852 | `h2_-31154_27674` |
| 39.0426 | -94.6258 | -10533695.871906146 | 4727775.495337319 | -31141.473655331323 | 27675.20915291077 | `h2_-31141_27675` |
| 39.0639 | -94.5887 | -10529565.918797716 | 4730828.836890181 | -31129.263997155515 | 27676.921761085403 | `h2_-31129_27677` |
| 39.0852 | -94.5516 | -10525435.965689285 | 4733883.09986219 | -31117.054338979695 | 27678.63672835947 | `h2_-31117_27679` |
| 39.1065 | -94.5145 | -10521306.012580855 | 4736938.285231982 | -31104.844680803883 | 27680.354057238586 | `h2_-31105_27680` |
| 39.1278 | -94.4774 | -10517176.059472425 | 4739994.3939793585 | -31092.635022628074 | 27682.07375023132 | `h2_-31093_27682` |
| 39.1491 | -94.4403 | -10513046.106363991 | 4743051.427085246 | -31080.425364452254 | 27683.795809849118 | `h2_-31081_27684` |
| 39.1704 | -94.4032 | -10508916.153255563 | 4746109.385531727 | -31068.21570627645 | 27685.520238606405 | `h2_-31068_27685` |
| 39.1917 | -94.3661 | -10504786.200147133 | 4749168.270302028 | -31056.006048100637 | 27687.247039020524 | `h2_-31056_27687` |
| 39.213 | -94.329 | -10500656.247038702 | 4752228.082380532 | -31043.79638992482 | 27688.976213611775 | `h2_-31044_27689` |
| 39.2343 | -94.2919 | -10496526.293930274 | 4755288.822752765 | -31031.586731749016 | 27690.707764903393 | `h2_-31032_27691` |

`cubeRound` vectors use raw `qf, rf` inputs. The rows at -0.5 and -2.5 catch the JS rounding trap. The row at 0.6, -0.2 catches a floating-point tie: `-0.6 + 0.2` is `-0.39999999999999997`.

| qf   | rf    | q   | r   | id        |
| ---- | ----- | --- | --- | --------- |
| 0.4  | 0.4   | 0   | 1   | `h2_0_1`  |
| 0.6  | -0.2  | 0   | 0   | `h2_0_0`  |
| -0.5 | 0     | 0   | 0   | `h2_0_0`  |
| 0.5  | 0     | 1   | 0   | `h2_1_0`  |
| -2.5 | 1.25  | -2  | 1   | `h2_-2_1` |
| 1.5  | -0.75 | 2   | -1  | `h2_2_-1` |
| -0.3 | -0.3  | 0   | 0   | `h2_0_0`  |
| 0.34 | 0.33  | 1   | 0   | `h2_1_0`  |
| -0.6 | 0.2   | 0   | 0   | `h2_0_0`  |
| 2.49 | -1.2  | 2   | -1  | `h2_2_-1` |

### 5.5 Test vectors: cell id to center and corners (TS output, `[latitude, longitude]`, reference latitude 39.1)

`h2_0_0`:

```json
{
  "center": [0, 0],
  "corners": [
    [0, 0.0020257187365270014],
    [0.0017543238864825344, 0.001012859368263501],
    [0.0017543238864825344, -0.0010128593682635],
    [0, -0.0020257187365270014],
    [-0.0017543238864825344, -0.0010128593682635016],
    [-0.0017543238864825344, 0.001012859368263501]
  ]
}
```

`h2_1_0`:

```json
{
  "center": [0.0017543238864825344, 0.0030385781047905015],
  "corners": [
    [0.0017543238864825344, 0.005064296841317504],
    [0.0035086477713239025, 0.004051437473054003],
    [0.0035086477713239025, 0.002025718736527002],
    [0.0017543238864825344, 0.0010128593682635005],
    [0, 0.002025718736527],
    [0, 0.004051437473054003]
  ]
}
```

`h2_0_1`:

```json
{
  "center": [0.0035086477713239025, 0],
  "corners": [
    [0.0035086477713239025, 0.0020257187365270014],
    [0.005262971652870216, 0.001012859368263501],
    [0.005262971652870216, -0.0010128593682635],
    [0.0035086477713239025, -0.0020257187365270014],
    [0.0017543238864825344, -0.0010128593682635016],
    [0.0017543238864825344, 0.001012859368263501]
  ]
}
```

`h2_-1_1`:

```json
{
  "center": [0.0017543238864825344, -0.0030385781047905015],
  "corners": [
    [0.0017543238864825344, -0.0010128593682635005],
    [0.0035086477713239025, -0.002025718736527001],
    [0.0035086477713239025, -0.004051437473054002],
    [0.0017543238864825344, -0.005064296841317504],
    [0, -0.004051437473054004],
    [0, -0.002025718736527001]
  ]
}
```

`h2_-31126_27688`:

```json
{
  "center": [39.09851759000389, -94.57878208970918],
  "corners": [
    [39.09851759000389, -94.57675637097263],
    [39.09987904223374, -94.5777692303409],
    [39.09987904223374, -94.57979494907744],
    [39.09851759000389, -94.5808078084457],
    [39.0971561114843, -94.57979494907744],
    [39.0971561114843, -94.5777692303409]
  ]
}
```

`h2_-26667_13283`:

```json
{
  "center": [-0.17718643014191146, -81.02976232044831],
  "corners": [
    [-0.17718643014191146, -81.02773660171178],
    [-0.17543211456107854, -81.02874946108005],
    [-0.17543211456107854, -81.03077517981657],
    [-0.17718643014191146, -81.03178803918485],
    [-0.17894074555661765, -81.03077517981657],
    [-0.17894074555661765, -81.02874946108005]
  ]
}
```

Invalid ids, such as `h3_1_2` or `x`: corners are `[]` and the center is `null`.

To regenerate a large vector file for a Swift unit test:

```bash
cat > /tmp/gen.ts <<'EOF'
import { latLngToH3, h3ToCoordinates } from "./lib/hexgrid/src/index.ts";
let seed = 22; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const out = [];
// Pick a box around your area: lat0..lat0+dLat, lng0..lng0+dLng.
const lat0 = 38.8, dLat = 0.6, lng0 = -94.9, dLng = 0.7;
for (let i = 0; i < 20000; i++) { const lat = lat0 + rnd()*dLat, lng = lng0 + rnd()*dLng; const cell = latLngToH3(lat, lng);
  out.push({ lat, lng, cell, corners: h3ToCoordinates(cell).map(c => [c.latitude, c.longitude]) }); }
console.log(JSON.stringify(out));
EOF
node_modules/.bin/tsx /tmp/gen.ts > hex-vectors.json   # run from repo root
```

### 5.6 Map drawing rules that depend on the grid (from repo `CLAUDE.md`)

- Community cells are drawn in steel blue `rgba(50,120,200,α)`, with α log-scaled by `walkCount`.
- Personal cells are drawn in `rgba(180,50,35,α)`, on top of the community layer.
- The current walk's own cells use the brand accent (`brand.accent`) at 0.3 fill and 0.6 stroke.
- Each layer draws at most 300 polygons, and only cells in the viewport (cull using `center`).

---

## 6. Bundled data the app needs

There is no runtime download of content. Both apps bundle the same files, so prompts, Scripture and the guide work offline.

| Data               | Source                                         | Copied to (by `pnpm run church:apply`)                                              | Notes                                                                                                                                                                    |
| ------------------ | ---------------------------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Prayer prompts     | `content/prompts.json`                         | `artifacts/prayer-walk/lib/content/`, `artifacts/prayer-walk-ios/PrayerWalk/Resources/Data/` | `{themes, prompts: [{id, theme, title, body, scripture?, scriptureRef?}]}`. Used by the walk prompts screen with a theme filter.                                     |
| Passage index      | `content/passages.json`                        | same                                                                                | `{themes, passages: [{id, theme, title, ref}]}`.                                                                                                                         |
| Passage text       | `content/passage-text.json`                    | same                                                                                | `{translation, text: {<passageId>: "..."}}` with `\n` line breaks. Keys match `passages[].id`. The translation name, abbreviation, notice and link shown come from `scripture` in church.json. |
| Prayer Walk Guide  | `content/guide.json`                           | same                                                                                | `{title, intro, verse, verseRef, promise, appLine, whatToPray, walks: [{name, text}]}`. Swift falls back to a short built-in guide if the file is missing.               |
| Campus map centers | `campuses` in church.json                      | `ChurchConfig.campuses` (Swift), `@workspace/church-config` (Expo)                  | Used only to center the map when location is unavailable. Campuses without coordinates (for example an online campus) and `unassigned` have none.                      |
| Default map center | `map.defaultCenter` in church.json             | same                                                                                | The map's fallback center.                                                                                                                                               |
| Campus names       | the server (`GET /campuses`)                   | none                                                                                | **There is no client fallback list.** Onboarding shows an error with Retry if `GET /campuses` fails or returns empty.                                                    |
| Campaign zone      | the server (`GET /campaigns/active`)           | none                                                                                | Nothing is bundled.                                                                                                                                                      |
| Read-aloud audio   | optional, added by the church                  | `PrayerWalk/Resources/Audio/` (Swift), `assets/audio/` + `lib/recordings.ts` (Expo) | `prompt-<id>.m4a`, `passage-<id>.m4a`. When a file is missing the listen button is hidden. None ship with the template.                                                 |
| Map style          | none                                           | none                                                                                | **No custom style JSON.** Apple Maps muted standard, dark. In SwiftUI: `.mapStyle(.standard(emphasis: .muted))` with `.preferredColorScheme(.dark)`.                     |
| Fonts              | `@expo-google-fonts/inter@0.4.2`               | `PrayerWalk/Resources/Fonts` (Swift)                                                | Inter 400, 500, 600, 700, listed under `UIAppFonts`.                                                                                                                     |
| Design tokens      | `brand` in church.json                         | `ChurchConfig.Brand` (Swift), `constants/colors.ts` (Expo)                          | background, card, text, muted, accent (fills), accentLight (fills and borders), accentText (text-safe). Fixed neutral border `#414042`. Radii: sheet 24, card 16, button 12. Dark only. |

### Local storage keys

| Data                               | Swift                                                    | Expo                         |
| ---------------------------------- | -------------------------------------------------------- | ---------------------------- |
| Device id                          | Keychain (section 2), plain fallback in UserDefaults     | Keychain via expo-secure-store |
| Unsent walks (outbox)              | `Application Support/<bundle id>/PrayerWalkStore/prayer-walk-outbox.json` | AsyncStorage `prayer-walk-outbox` |
| In-progress walk, reflection draft | `.../prayer-walk-store.json` (`{"state": {...}, "version": 1}`) | AsyncStorage `prayer-walk-store` |
| Registration status                | UserDefaults `prayer-walk-registration-status`           | AsyncStorage `prayer-walk-registration-status` |
| Age notice shown                   | UserDefaults `prayer-walk-age-gate-blocked`              | AsyncStorage `prayer-walk-age-gate-blocked` |
| Story guidelines accepted          | UserDefaults `prayer-walk-story-guidelines-accepted`     | AsyncStorage `prayer-walk-story-guidelines-accepted` |
