# Threat Model

## Project Overview

Prayer Walk is a mobile app (Expo/React Native for Android, plus a native Swift iPhone app) for a church, often with several campuses, configured in `lib/church-config/church.json`. Members record GPS-tracked prayer walks; routes convert to hexagonal coverage cells displayed on a shared anonymous community map. The backend is an Express/TypeScript API server backed by PostgreSQL (Drizzle ORM). Authentication is anonymous: each device generates a stable device ID (`dev_` + a CSPRNG UUID from expo-crypto; older installs keep their legacy id) sent as a Bearer token — there are no passwords or user accounts in the traditional sense.

Deployed on Railway by default (one container behind Railway's edge proxy, one trusted proxy hop) with **public visibility** at the church's API domain (`api.domain` in church.json, `PUBLIC_DOMAIN` on the server). If you host elsewhere, recheck the `trust proxy` setting below.

## Assets

- **Walk data** — GPS routes (`routeJson`), personal reflections, cell coverage. Contains location history and private devotional notes.
- **User profile** — email, phone number, zip code (optional fields users may provide). PII under reasonable privacy expectations.
- **Device IDs** — serve as both identity and the sole authentication credential. Leakage allows permanent impersonation of that user.
- **Community coverage aggregate** — anonymous hex-cell walk counts. Low sensitivity; intentionally public.

## Trust Boundaries

- **Mobile client → API server** — all requests cross this boundary via HTTPS. The API authenticates via Bearer device ID; the client is untrusted. Zod validates inputs server-side.
- **API server → PostgreSQL** — Drizzle ORM with parameterized queries; no raw SQL concatenation.
- **Authenticated vs. unauthenticated endpoints** — `/walks`, `/walks/stats`, `/walks/:id`, `/users/me` require `requireDevice`; `/walks/community`, `/coverage`, `/coverage/stats`, `/campaigns/active`, `/campuses` are public by design.
- **Public internet exposure** — the API is reachable from the public internet; rate limiters and CORS are the perimeter controls. In production CORS allows only `ALLOWED_ORIGINS` and the app's own published domain (`PUBLIC_DOMAIN`). Localhost origins are dev-only. Requests with no Origin (the native app, curl) are allowed; disallowed origins get no CORS headers rather than an error.

## Scan Anchors

- **API entry point**: `artifacts/api-server/src/app.ts` → `artifacts/api-server/src/routes/`
- **Auth middleware**: `artifacts/api-server/src/middlewares/device-auth.ts`
- **Rate limiting**: `artifacts/api-server/src/middlewares/rate-limit.ts` (global 300/min per IP, public reads 120/min per IP, per-device route limits)
- **Server-side input bounds**: `artifacts/api-server/src/lib/validation.ts` (walk bounds, campus existence, email/phone)
- **Highest-risk routes**: `POST /api/walks`, `GET /api/walks/:id`, `DELETE /api/users/me`, `PATCH /api/users/me`
- **Public routes (intentionally unauthenticated)**: `/api/walks/community`, `/api/coverage`, `/api/coverage/stats`, `/api/campaigns/active`, `/api/campuses`
- **Route validation and cell computation**: `artifacts/api-server/src/lib/route.ts` (parse routeJson, server-side cells via `@workspace/hexgrid`, distance check, end trimming)
- **Postgres-backed daily caps**: `artifacts/api-server/src/lib/caps.ts`
- **Community snapshot cache**: `artifacts/api-server/src/lib/cache.ts`
- **Container**: `Dockerfile` (multi-stage; runtime holds only esbuild bundles and runs as `node`)

## Threat Categories

### Spoofing

The device ID IS the identity — there are no credentials to verify beyond the ID matching the regex `^[A-Za-z0-9_-]{8,128}$`. Any party who knows a device ID can permanently act as that user. The ID cannot be rotated or revoked (only the whole account can be deleted). If a device ID leaks (e.g., from logs, network traffic, or physical device access), there is no recovery path short of account deletion.

All authenticated routes enforce `requireDevice` server-side. The community/coverage/campaign routes are deliberately unauthenticated.

### Tampering

All database queries use Drizzle ORM with parameterized statements — no raw SQL string concatenation. Input validation uses Zod with enforced maximums (routeJson ≤ 1 MB, h3Cells ≤ 5000 items, reflection ≤ 5000 chars), plus server-side bounds on walk POST: distanceMiles 0..50, integer partySize 1..100, clientWalkId `^[A-Za-z0-9_-]{1,100}$`, endedAt ≥ startedAt (5 min clock tolerance) and ≤ now + 2 h, duration ≤ 7 days. Bounds are deliberately loose because the app treats a 4xx as a permanent save failure. `campusId` must exist in `campuses` on walk POST and PATCH /users/me (the `unassigned` sentinel is a real row), and on the public reads it must be a known campus before it is used as a cache key or filter. PATCH /users/me validates email format and a loose phone pattern (7-20 digits). Walk ownership is verified on reads (`eq(walksTable.userId, req.deviceId!)`).

Walk cells are computed by the server, not asserted by the client. POST /walks parses `routeJson` (a JSON array of at most 5001 points, each with a finite lat in -90..90 and lng in -180..180; an empty array is allowed), computes one cell per point with the same flat-top grid the app uses (`lib/hexgrid`, shared by both), and ignores the client's `h3Cells`. Cells are per point, never along a line, so GPS gaps and segment breaks are never bridged. The walk is rejected when the claimed distanceMiles exceeds 2 × the route's own point-to-point length + 0.1 mi, or when the computed cells exceed min(5000, 40 × miles + 100). For walks the app decimated (over ~5000 points), a cell whose only fix was dropped is lost; that is accepted. A route can still be fabricated point by point; the caps below bound what a fabricated route can add to the public map.

Only part of a walk reaches the public `covered_cells` aggregate (each `walk_cells` row has `is_public`): the app is used worldwide, so there is no geographic limit. Each device adds at most 300 public cells per rolling 24 h; past that its walks save with personal cells only. Campaign progress counts only public cells.

### Information Disclosure

Walks endpoint (`GET /walks/:id`) scopes lookup to the calling device's userId — cross-user read is not possible. The community feed explicitly omits `routeJson`, `reflection` and the cell count, and reports `startedAt` as the walk's US Eastern date only (sent as 12:00 UTC on that date) with `endedAt` = that start + the duration rounded to 5 minutes.

The public map is protected against isolating one walk: (1) every cell touched within 200 m of a walk's start or end, measured along the route or in a straight line, stays personal, so a home or parked car is not published and a walk under ~400 m publishes nothing; (2) the community reads (coverage, coverage stats, campaign, feed) are served from in-memory snapshots that expire on fixed 10-minute wall-clock boundaries and are never cleared by a save, so two reads moments apart can't be diffed. Residual risk: two snapshots 10 minutes apart still differ by every walk saved in between, so in a quiet window one walk's middle section can be isolated; single-walker cells also remain visible. A k-anonymity threshold (only show cells with 2+ walkers) would close this at a product cost. With more than one instance, each holds its own snapshot.

GET /users/me never creates a row; an unknown device gets a default empty profile, and the row is created by the first PATCH or walk save. Account deletion subtracts only the cells that were published (`is_public`), so the aggregate returns exactly to its prior state. Every error body is `{ "message": ... }`, including the final error handler, unmatched paths (JSON 404) and the 503 health check; stacks are never sent; 5xx messages are generic in production. Responses default to `Cache-Control: no-store` with `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, a `default-src 'none'` CSP, and HSTS in production; `x-powered-by` is disabled. Only the community reads (`/coverage` non-personal, `/coverage/stats`, `/campaigns/active`, `/walks/community`) send `Cache-Control: public, max-age=60`; personal coverage is `private, no-store`. The privacy site has its own CSP (`default-src 'self'`, `base-uri 'self'`, `form-action 'none'`, `frame-ancestors 'none'`). User profile data (email, phone, zip) is only accessible via `GET /users/me` which requires device auth.

### Denial of Service

Rate limiting is applied at all layers: a global limiter (300 req/min per IP, sized for many members behind one campus NAT), a public read limiter (120 req/min per IP; unauthenticated, so a self-chosen device id does not get its own bucket), walk submission limiter (20 per 15 min), and an authenticated read limiter (60 req/min). The authenticated limiters key on the device id when present (else IP); because device ids are self-chosen, walk POSTs also have a per-IP ceiling (300 per 15 min). These stores are in-memory per instance, so with N instances the effective limit is about N times higher. The abuse-relevant per-device caps live in Postgres and hold across restarts and instances: 30 walks per device per rolling 24 h (by server `created_at`; 429, which the app retries later) and 300 public cells per device per rolling 24 h, both read under a per-device advisory lock so concurrent saves can't race past them. GET /users/me no longer inserts rows, so unauthenticated-style token spraying can't grow the users table. Residual risk: an attacker rotating both device ids and IPs is bounded only by the per-IP limiters and per-walk bounds; real accounts or app attestation (App Attest / Play Integrity) would be needed to close that. `trust proxy` is 1 (one Railway edge-proxy hop; putting Cloudflare's proxy in front would make it two); if that is wrong, either all clients share one bucket or X-Forwarded-For becomes spoofable. JSON bodies are capped at 1.5 MB (largest real walk payload is ~1.2 MB). Community reads are served from the 10-minute snapshot cache (200 keys for validated coverage/stats/campaign keys, a separate 500-key store for feed pages; when full it serves uncached rather than evicting live snapshots).

### Elevation of Privilege

All app users are peers. The privileged API route is `GET /api/admin/stats`: aggregates only, behind a shared secret (`ADMIN_API_KEY`, constant-time compare, 20 requests/min per IP, 404 when unset), meant to be called server to server by an optional staff dashboard the church builds (which must require its own staff login and must never expose the key to a browser). The staff story review page (`/review/stories`) is the other privileged surface: HTTP Basic auth with `STORY_REVIEW_PASSWORD` (404 when unset), an HMAC form token against cross-site posts, a strict CSP and its own rate limit. No function-level access control gaps were found. The container runs as the unprivileged `node` user; the runtime image holds only the esbuild bundles (server, migration runner, seed), the built privacy site and the SQL migrations, with no node_modules, package manager or sources. `proxy-addr` is pinned to >= 2.0.8 (pnpm override) for the IPv4-mapped IPv6 trust bypass that affects `trust proxy`.
