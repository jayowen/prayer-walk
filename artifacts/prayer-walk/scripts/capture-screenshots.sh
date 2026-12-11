#!/usr/bin/env bash
#
# Captures the App Store screenshot set on the iOS Simulator.
#
# The iPhone 17 Pro Max simulator renders at 1320 x 2868, which is exactly the
# 6.9-inch size App Store Connect asks for, so the raw captures upload as-is
# with no resizing or cropping.
#
#   ./scripts/capture-screenshots.sh
#
# You drive the app; the script boots the simulator, points the app at a
# backend, and writes each capture when you press Enter. Output lands in
# ./screenshots/6.9-inch/.
#
# Requires: Xcode command line tools, Node, and a reachable API (see API_DOMAIN).

set -euo pipefail

DEVICE_NAME="${DEVICE_NAME:-iPhone 17 Pro Max}"
API_DOMAIN="${EXPO_PUBLIC_DOMAIN:-}"

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CHURCH_JSON="$PROJECT_DIR/../../lib/church-config/church.json"

# Simulated location: the map's default center from church.json, which gives
# the map real streets to draw on. Override with SIM_LAT / SIM_LNG.
SIM_LAT="${SIM_LAT:-$(node -p "require('$CHURCH_JSON').map.defaultCenter.latitude")}"
SIM_LNG="${SIM_LNG:-$(node -p "require('$CHURCH_JSON').map.defaultCenter.longitude")}"
OUT_DIR="$PROJECT_DIR/screenshots/6.9-inch"

if [[ -z "$API_DOMAIN" ]]; then
  cat >&2 <<'MSG'
Set EXPO_PUBLIC_DOMAIN first so the app has a backend to talk to.

  Published backend:
    EXPO_PUBLIC_DOMAIN=your-published-domain.example ./scripts/capture-screenshots.sh

  Local backend on port 8080:
    EXPO_PUBLIC_DOMAIN=http://localhost:8080 ./scripts/capture-screenshots.sh
MSG
  exit 1
fi

UDID="$(xcrun simctl list devices available \
  | grep -F "$DEVICE_NAME (" \
  | head -1 \
  | sed -E 's/.*\(([0-9A-F-]{36})\).*/\1/')"

if [[ -z "$UDID" ]]; then
  echo "No available simulator named \"$DEVICE_NAME\". Install it in Xcode > Settings > Components." >&2
  exit 1
fi

mkdir -p "$OUT_DIR"

echo "Device : $DEVICE_NAME ($UDID)"
echo "API    : $API_DOMAIN"
echo "Output : $OUT_DIR"
echo

xcrun simctl boot "$UDID" 2>/dev/null || true
open -a Simulator
sleep 5

# A clean status bar keeps the screenshots consistent: full signal, full
# battery, and 9:41 — the time Apple uses in its own marketing.
xcrun simctl status_bar "$UDID" override \
  --time "9:41" \
  --dataNetwork wifi \
  --wifiMode active \
  --wifiBars 3 \
  --cellularMode active \
  --cellularBars 4 \
  --batteryState charged \
  --batteryLevel 100

xcrun simctl location "$UDID" set "$SIM_LAT,$SIM_LNG"

echo "Starting Metro. Leave this running; press i in the Expo window if the app"
echo "does not open by itself."
echo
( cd "$PROJECT_DIR" && EXPO_PUBLIC_DOMAIN="$API_DOMAIN" npx expo start --ios ) &
METRO_PID=$!
trap 'kill "$METRO_PID" 2>/dev/null || true; xcrun simctl status_bar "$UDID" clear 2>/dev/null || true' EXIT

shoot() {
  local name="$1" instruction="$2"
  echo
  echo "── $name"
  echo "   $instruction"
  read -r -p "   Press Enter to capture... " _
  xcrun simctl io "$UDID" screenshot --type=png "$OUT_DIR/$name.png" >/dev/null
  echo "   saved $OUT_DIR/$name.png"
}

cat <<'MSG'

Screens to capture, in listing order. Take your time between shots — nothing
is timed.
MSG

shoot "01-coverage-map" \
  "Map tab. Wait for the community hexes to draw, then frame the city."
shoot "02-active-walk"  \
  "Tap Begin Walk, choose a group size, and let the timer and route build."
shoot "03-prayer-prompts" \
  "On the walk screen tap Prayer Prompts and land on a card with scripture."
shoot "04-walk-summary" \
  "End the walk to reach the summary with the route, miles and reflection box."
shoot "05-passages" \
  "Passages tab, opened to Psalm 23."
shoot "06-profile" \
  "Profile tab, showing all-time stats."

echo
echo "Done. ${OUT_DIR}:"
ls -1 "$OUT_DIR"
echo
echo "Every file is 1320 x 2868 and uploads to App Store Connect as-is."
