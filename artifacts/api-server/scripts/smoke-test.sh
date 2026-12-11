#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# Production smoke test for the Prayer Walk API.
#
# Usage:
#   DOMAIN=your-api-domain bash artifacts/api-server/scripts/smoke-test.sh
#
# Tests every critical endpoint against the live production API and exits
# non-zero on the first failure.  Run before submitting a binary to
# App Store Connect to confirm the production domain is reachable and correct.
# ---------------------------------------------------------------------------

set -euo pipefail

DOMAIN="${DOMAIN:-}"
if [[ -z "$DOMAIN" ]]; then
  echo "ERROR: Set DOMAIN to the production host before running."
  echo "  DOMAIN=your-api-domain bash $0"
  exit 1
fi

BASE="${BASE_URL:-https://${DOMAIN}}/api"
new_uuid() {
  if command -v uuidgen >/dev/null 2>&1; then uuidgen
  elif [[ -r /proc/sys/kernel/random/uuid ]]; then cat /proc/sys/kernel/random/uuid
  else node -e 'console.log(require("node:crypto").randomUUID())'
  fi
}
DEVICE_ID="smoke-$(new_uuid | tr A-Z a-z)"
PASS=0
FAIL=0

green() { printf '\033[32m✓\033[0m %s\n' "$*"; }
red()   { printf '\033[31m✗\033[0m %s\n' "$*"; }

assert_status() {
  local label="$1" expected="$2" actual="$3" body="$4"
  if [[ "$actual" == "$expected" ]]; then
    green "$label (HTTP $actual)"
    PASS=$((PASS + 1))
  else
    red "$label — expected HTTP $expected, got $actual. Body: $body"
    FAIL=$((FAIL + 1))
  fi
}

assert_contains() {
  local label="$1" needle="$2" haystack="$3"
  if echo "$haystack" | grep -q "$needle"; then
    green "$label (contains \"$needle\")"
    PASS=$((PASS + 1))
  else
    red "$label — expected \"$needle\" in: $haystack"
    FAIL=$((FAIL + 1))
  fi
}

echo "=== Prayer Walk API — production smoke test ==="
echo "    Base URL : $BASE"
echo "    Device   : $DEVICE_ID"
echo ""

# ---------------------------------------------------------------------------
# 1. Health check — no auth, no device ID required
# ---------------------------------------------------------------------------
resp=$(curl -s -w '\n%{http_code}' "$BASE/healthz")
body=$(echo "$resp" | sed '$d')
code=$(echo "$resp" | tail -n 1)
assert_status "Health check" "200" "$code" "$body"
assert_contains "Health response contains status:ok" '"status":"ok"' "$body"

# ---------------------------------------------------------------------------
# 2. CORS — native mobile clients (no Origin header) must pass through;
#    browser requests from unknown origins must be rejected.
# ---------------------------------------------------------------------------
resp_headers=$(curl -sI "$BASE/healthz" -H "Origin: https://evil.example.com")
if echo "$resp_headers" | grep -qi "access-control-allow-origin: https://evil.example.com"; then
  red "CORS — evil browser origin was granted access (FAIL)"
  FAIL=$((FAIL + 1))
else
  green "CORS — unknown browser origin correctly blocked"
  PASS=$((PASS + 1))
fi

# ---------------------------------------------------------------------------
# 3. Campus list — public, no auth
# ---------------------------------------------------------------------------
resp=$(curl -s -w '\n%{http_code}' "$BASE/campuses")
body=$(echo "$resp" | sed '$d')
code=$(echo "$resp" | tail -n 1)
assert_status "Campus list" "200" "$code" "$body"
assert_contains "Campus list non-empty (has id)" '"id"' "$body"

# ---------------------------------------------------------------------------
# 4. Active campaigns — public, no auth
# ---------------------------------------------------------------------------
resp=$(curl -s -w '\n%{http_code}' "$BASE/campaigns/active")
body=$(echo "$resp" | sed '$d')
code=$(echo "$resp" | tail -n 1)
assert_status "Active campaigns" "200" "$code" "$body"

# ---------------------------------------------------------------------------
# 5. Coverage map — public, no auth
# ---------------------------------------------------------------------------
resp=$(curl -s -w '\n%{http_code}' "$BASE/coverage")
body=$(echo "$resp" | sed '$d')
code=$(echo "$resp" | tail -n 1)
assert_status "Coverage map" "200" "$code" "$body"

# ---------------------------------------------------------------------------
# 6. Profile — a new device gets a default empty profile (no row is created)
# ---------------------------------------------------------------------------
resp=$(curl -s -w '\n%{http_code}' \
  "$BASE/users/me" \
  -H "Authorization: Bearer $DEVICE_ID")
body=$(echo "$resp" | sed '$d')
code=$(echo "$resp" | tail -n 1)
assert_status "Get profile (default for new device)" "200" "$code" "$body"
assert_contains "Profile has id" '"id"' "$body"
assert_contains "New profile has no campus" '"campusId":null' "$body"

# 7. Save a walk  (POST /walks — 201 on success, idempotent on clientWalkId)
#    routeJson is a JSON-encoded string (a string whose value is a JSON array).
#    The server computes cells from the route and ignores h3Cells.
#
#    The route is a straight ~300 m line of 13 points (0.18 mi claimed)
#    starting at SMOKE_LAT,SMOKE_LNG. The default start is open ocean in the
#    mid-Atlantic, so it is never near any church's map. The server never
#    publishes cells within 200 m of a walk's start or end, so a walk this
#    short adds nothing to the public coverage map wherever it starts, and the
#    account deletion in step 12 removes its personal cells. Running this
#    against production leaves no trace on the community map.
# ---------------------------------------------------------------------------
SMOKE_LAT="${SMOKE_LAT:-0.5}"
SMOKE_LNG="${SMOKE_LNG:--25.0}"
CLIENT_WALK_ID="smoke-walk-$(date +%s)"
ROUTE_POINTS=$(awk -v lat="$SMOKE_LAT" -v lng="$SMOKE_LNG" 'BEGIN {
  out = ""
  for (i = 0; i < 13; i++) {
    sep = (i == 0) ? "" : ","
    out = out sep sprintf("{\\\"lat\\\":%.6f,\\\"lng\\\":%.6f}", lat + i * 0.00018, lng + i * 0.00015)
  }
  print out
}')
ROUTE_JSON="\"[${ROUTE_POINTS}]\""
walk_payload="{\"clientWalkId\":\"${CLIENT_WALK_ID}\",\"routeJson\":${ROUTE_JSON},\"h3Cells\":[],\"distanceMiles\":0.18,\"partySize\":1,\"startedAt\":\"2026-08-18T10:00:00.000Z\",\"endedAt\":\"2026-08-18T10:06:00.000Z\"}"
resp=$(curl -s -w '\n%{http_code}' \
  -X POST "$BASE/walks" \
  -H "Authorization: Bearer $DEVICE_ID" \
  -H "Content-Type: application/json" \
  -d "$walk_payload")
body=$(echo "$resp" | sed '$d')
code=$(echo "$resp" | tail -n 1)
assert_status "Save walk" "201" "$code" "$body"
assert_contains "Walk response has id" '"id"' "$body"
assert_contains "Server computed the route's cells" '"cellCount":[1-9]' "$body"

# ---------------------------------------------------------------------------
# 7b. Forged walk — 20 miles claimed for the same ~300 m route is rejected
# ---------------------------------------------------------------------------
forged_payload="{\"clientWalkId\":\"${CLIENT_WALK_ID}-forged\",\"routeJson\":${ROUTE_JSON},\"h3Cells\":[],\"distanceMiles\":20,\"partySize\":1,\"startedAt\":\"2026-08-18T10:00:00.000Z\",\"endedAt\":\"2026-08-18T10:06:00.000Z\"}"
resp=$(curl -s -w '\n%{http_code}' \
  -X POST "$BASE/walks" \
  -H "Authorization: Bearer $DEVICE_ID" \
  -H "Content-Type: application/json" \
  -d "$forged_payload")
body=$(echo "$resp" | sed '$d')
code=$(echo "$resp" | tail -n 1)
assert_status "Forged distance rejected" "400" "$code" "$body"
assert_contains "Error body uses message" '"message"' "$body"

# ---------------------------------------------------------------------------
# 8. Walk list
# ---------------------------------------------------------------------------
resp=$(curl -s -w '\n%{http_code}' \
  "$BASE/walks" \
  -H "Authorization: Bearer $DEVICE_ID")
body=$(echo "$resp" | sed '$d')
code=$(echo "$resp" | tail -n 1)
assert_status "Walk list" "200" "$code" "$body"

# ---------------------------------------------------------------------------
# 9. Personal walk stats
# ---------------------------------------------------------------------------
resp=$(curl -s -w '\n%{http_code}' \
  "$BASE/walks/stats" \
  -H "Authorization: Bearer $DEVICE_ID")
body=$(echo "$resp" | sed '$d')
code=$(echo "$resp" | tail -n 1)
assert_status "Walk stats" "200" "$code" "$body"

# ---------------------------------------------------------------------------
# 10. Auth required — request without device token must be rejected
# ---------------------------------------------------------------------------
resp=$(curl -s -w '\n%{http_code}' "$BASE/walks")
code=$(echo "$resp" | tail -n 1)
assert_status "Auth required (no token → 401)" "401" "$code" ""

# ---------------------------------------------------------------------------
# 11. Unknown path — JSON 404 in the same { message } shape
# ---------------------------------------------------------------------------
resp=$(curl -s -w '\n%{http_code}' "$BASE/no-such-route")
body=$(echo "$resp" | sed '$d')
code=$(echo "$resp" | tail -n 1)
assert_status "Unknown path (404)" "404" "$code" "$body"
assert_contains "404 body uses message" '"message"' "$body"

# ---------------------------------------------------------------------------
# 12. Account deletion — removes the smoke-test device's data (204 No Content)
# ---------------------------------------------------------------------------
resp=$(curl -s -w '\n%{http_code}' \
  -X DELETE "$BASE/users/me" \
  -H "Authorization: Bearer $DEVICE_ID")
body=$(echo "$resp" | sed '$d')
code=$(echo "$resp" | tail -n 1)
assert_status "Account deletion" "204" "$code" "$body"

# ---------------------------------------------------------------------------
# Summary
# ---------------------------------------------------------------------------
echo ""
echo "=== Results ==="
echo "    Passed : $PASS"
echo "    Failed : $FAIL"
echo ""
if [[ "$FAIL" -eq 0 ]]; then
  echo "All checks passed. Production API is ready for App Review."
  echo ""
  echo "URLs for App Store Connect:"
  echo "  API health  : $BASE/healthz"
  echo "  Privacy URL : https://${DOMAIN}/privacy/"
  exit 0
else
  echo "FAIL: $FAIL check(s) did not pass. Investigate before submitting."
  exit 1
fi
