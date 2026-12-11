#!/usr/bin/env node
/**
 * Release preflight. Fails loudly on the mistakes that produce an App Store
 * rejection or a dead-on-arrival build.
 *
 * Runs in two places:
 *  - locally:  node scripts/preflight.js        (or `pnpm run preflight`)
 *  - on EAS:   wired to the `eas-build-pre-install` npm hook, so a build with
 *              a placeholder API domain fails on the build server instead of
 *              shipping an app that cannot reach its backend.
 */

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const projectRoot = path.resolve(__dirname, "..");
const staticJson = JSON.parse(
  fs.readFileSync(path.join(projectRoot, "app.json"), "utf8"),
);
// app.config.js fills in the church's name, ids and permission text from
// lib/church-config/church.json. Check the resolved config, not app.json alone.
const resolveConfig = require(path.join(projectRoot, "app.config.js"));
const church = require(path.join(projectRoot, "..", "..", "lib", "church-config", "church.json"));
const appJson = { expo: resolveConfig({ config: staticJson.expo }) };
const ios = appJson.expo?.ios ?? {};

const problems = [];
const notes = [];
const warnings = [];

// EAS sets EAS_BUILD_PROFILE; treat anything not explicitly "production" as a
// dev/preview build where a local or preview API domain is legitimate.
const profile = process.env.EAS_BUILD_PROFILE ?? null;
const isReleaseBuild = profile === "production";
// EXPO_PUBLIC_DOMAIN overrides the API domain in church.json (extra.apiDomain).
const domainFromEnv = (process.env.EXPO_PUBLIC_DOMAIN ?? "").trim();
const domain = domainFromEnv || String(appJson.expo?.extra?.apiDomain ?? "").trim();

// --- API domain ------------------------------------------------------------
/**
 * Dev and internal hosts must never be baked into a release binary: old
 * Dev tunnels (ngrok, Expo tunnels), loopback/unspecified addresses, private LAN
 * addresses and mDNS (.local) names. A reviewer's device cannot reach any of
 * them.
 */
function isDevOrInternalDomain(raw) {
  // Drop any protocol and path so "https://localhost:8080/" is caught too.
  let host = raw
    .trim()
    .replace(/^[a-z]+:\/\//i, "")
    .replace(/\/.*$/, "");
  if (host.startsWith("[")) {
    host = host.replace(/\]:.*$/, "]");
  } else {
    host = /^[^:]*:\d+$/.test(host) ? host.replace(/:\d+$/, "") : host;
  }
  host = host.replace(/\.+$/, "");
  return (
    /\.ngrok(-free)?\.(app|io|dev)$/i.test(host) ||
    /\.exp\.direct$/i.test(host) ||
    /^localhost$/i.test(host) ||
    /^127\.\d+\.\d+\.\d+$/.test(host) ||
    host === "::1" ||
    host === "[::1]" ||
    host === "0.0.0.0" ||
    /^10\.\d+\.\d+\.\d+$/.test(host) ||
    /^192\.168\.\d+\.\d+$/.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(host) ||
    /^169\.254\.\d+\.\d+$/.test(host) ||
    /\.local$/i.test(host)
  );
}

/** example.org / example.com / example.net are reserved and never resolve. */
function isPlaceholderDomain(raw) {
  const host = raw.trim().replace(/^[a-z]+:\/\//i, "").replace(/[/:].*$/, "");
  return /(^|\.)example\.(org|com|net)$/i.test(host) || /SET-PUBLISHED-DOMAIN-HERE/i.test(host);
}

if (!domain) {
  problems.push(
    "No API domain: set api.domain in lib/church-config/church.json (or EXPO_PUBLIC_DOMAIN). The app will have no API to talk to.",
  );
} else if (isReleaseBuild && isPlaceholderDomain(domain)) {
  problems.push(
    `The API domain is still a placeholder ("${domain}"). Set api.domain in ` +
      "lib/church-config/church.json to your published server before building.",
  );
} else if (isReleaseBuild && isDevOrInternalDomain(domain)) {
  problems.push(
    `EXPO_PUBLIC_DOMAIN points at "${domain}" in a production build. Dev and ` +
      "internal hosts (ngrok and Expo tunnels, localhost, loopback, 0.0.0.0, LAN " +
      "addresses, *.local) are not reachable from a reviewer's device. Use the " +
      "public https API domain.",
  );
} else if (isReleaseBuild && /^http:\/\//i.test(domain)) {
  problems.push(
    `EXPO_PUBLIC_DOMAIN uses plain http ("${domain}"). App Transport Security ` +
      "blocks cleartext requests in a release build; use https.",
  );
} else {
  notes.push(`API domain: ${domain}${domainFromEnv ? " (from EXPO_PUBLIC_DOMAIN)" : " (from church.json)"}`);
}

// --- iOS submission requirements -------------------------------------------
if (!ios.bundleIdentifier) {
  problems.push("app.iosBundleId is missing from lib/church-config/church.json.");
} else if (isReleaseBuild && /^org\.example\./i.test(ios.bundleIdentifier)) {
  problems.push(
    `Bundle id "${ios.bundleIdentifier}" is the template placeholder. Set app.iosBundleId ` +
      "and app.androidPackage in lib/church-config/church.json.",
  );
} else {
  notes.push(`Bundle id: ${ios.bundleIdentifier}`);
}

// The string now lives in the expo-location config plugin (which writes it to
// Info.plist); fall back to ios.infoPlist in case someone moves it back.
const locationPlugin = (appJson.expo?.plugins ?? []).find(
  (entry) => Array.isArray(entry) && entry[0] === "expo-location",
);
const locationString =
  locationPlugin?.[1]?.locationWhenInUsePermission ??
  ios.infoPlist?.NSLocationWhenInUseUsageDescription;
if (!locationString) {
  problems.push(
    "NSLocationWhenInUseUsageDescription is missing (set locationWhenInUsePermission " +
      "on the expo-location plugin; app.config.js writes it). The app calls " +
      "expo-location, so iOS will crash on the permission prompt and App Review " +
      "will reject the build (Guideline 5.1.1).",
  );
} else if (locationString.length < 40) {
  problems.push(
    "NSLocationWhenInUseUsageDescription is too vague. App Review wants a " +
      "specific sentence about what the location is used for.",
  );
}

// Background location: the walk keeps recording while the screen is locked,
// under the When In Use permission only. The expo-location plugin adds the
// "location" background mode; nothing else may be declared, and the app must
// never ask for Always access.
const ALLOWED_BACKGROUND_MODES = ["location"];
const locationOptions = locationPlugin?.[1] ?? {};
if (locationOptions.isIosBackgroundLocationEnabled !== true) {
  problems.push(
    "expo-location plugin: isIosBackgroundLocationEnabled must be true. Walks keep " +
      "recording while the phone is locked, which needs the iOS \"location\" background mode.",
  );
}
for (const key of ["locationAlwaysAndWhenInUsePermission", "locationAlwaysPermission"]) {
  if (locationOptions[key] !== false) {
    problems.push(
      `expo-location plugin: ${key} must be false. The app only uses When In Use ` +
        "location; asking for Always access invites an App Review rejection.",
    );
  }
}
if (locationOptions.isAndroidBackgroundLocationEnabled) {
  problems.push(
    "expo-location plugin: isAndroidBackgroundLocationEnabled must be false. Android " +
      "walks record through a foreground service, not ACCESS_BACKGROUND_LOCATION.",
  );
}
if (!/locked/i.test(locationString ?? "") || !/no walk/i.test(locationString ?? "")) {
  problems.push(
    "NSLocationWhenInUseUsageDescription must say location is used during an active " +
      "walk, including while the screen is locked, and never when no walk is running.",
  );
}

function unexpectedBackgroundModes(modes) {
  if (modes === undefined) return [];
  if (!Array.isArray(modes)) return [String(modes)];
  return modes.filter((mode) => !ALLOWED_BACKGROUND_MODES.includes(mode));
}

const manualModes = unexpectedBackgroundModes(ios.infoPlist?.UIBackgroundModes);
if (manualModes.length > 0) {
  problems.push(
    `ios.infoPlist.UIBackgroundModes declares ${manualModes.join(", ")}. Only "location" ` +
      "(added by the expo-location plugin) is used; an unused background mode invites a rejection.",
  );
}

if (ios.infoPlist?.ITSAppUsesNonExemptEncryption !== false) {
  problems.push(
    "ios.infoPlist.ITSAppUsesNonExemptEncryption should be false (the app only " +
      "uses standard HTTPS). Without it every submission stalls on the export " +
      "compliance question.",
  );
}

// The in-app and web privacy policies show an effective date from church.json.
if (!String(church.privacy?.effectiveDate ?? "").trim()) {
  (isReleaseBuild ? problems : warnings).push(
    "church.json privacy.effectiveDate is empty. Set the date your privacy policy " +
      "takes effect (the apps and the web privacy page all show it).",
  );
}

if (!appJson.expo?.version)
  problems.push("expo.version is missing from app.json.");

// --- Resolved Info.plist (after config plugins) ----------------------------
// app.json alone does not show what plugins inject. Ask Expo for the
// introspected config, which runs the plugins without writing native files.
// If that cannot run here, warn and rely on the app.json checks above.
const FORBIDDEN_PLIST_KEYS = {
  NSCameraUsageDescription: "camera",
  NSMicrophoneUsageDescription: "microphone",
  NSPhotoLibraryUsageDescription: "photo library",
  NSLocationAlwaysUsageDescription: "always-on location",
  NSLocationAlwaysAndWhenInUseUsageDescription: "always-on location",
  // expo-secure-store adds this unless faceIDPermission is false in app.json.
  NSFaceIDUsageDescription: "Face ID",
};

function introspectInfoPlist() {
  // Use the project's own Expo CLI. Never fall back to `npx expo`: in the
  // eas-build-pre-install hook node_modules may not exist yet, and npx would
  // download an arbitrary expo version from the network.
  let expoCli;
  try {
    const expoPkg = require.resolve("expo/package.json", {
      paths: [projectRoot],
    });
    expoCli = path.join(path.dirname(expoPkg), "bin", "cli");
  } catch {
    return { error: "expo is not installed yet (dependencies not installed)" };
  }
  const result = spawnSync(
    process.execPath,
    [expoCli, "config", "--type", "introspect", "--json"],
    {
      cwd: projectRoot,
      encoding: "utf8",
      timeout: 120000,
      maxBuffer: 32 * 1024 * 1024,
      env: { ...process.env, CI: "1", EXPO_NO_TELEMETRY: "1" },
    },
  );
  if (result.error || result.status !== 0) {
    const reason =
      result.error?.message ?? (result.stderr || "").trim().split("\n").pop();
    return { error: reason || `exit code ${result.status}` };
  }
  try {
    const stdout = result.stdout;
    const config = JSON.parse(stdout.slice(stdout.indexOf("{")));
    const plist = config?._internal?.modResults?.ios?.infoPlist;
    if (!plist) return { error: "introspected config has no iOS Info.plist" };
    return { plist };
  } catch (err) {
    return { error: `could not parse expo config output (${err.message})` };
  }
}

const introspected = introspectInfoPlist();
if (introspected.error) {
  warnings.push(
    `Could not introspect the resolved Info.plist (${introspected.error}). ` +
      "Only app.json was checked; confirm permission keys in the built app.",
  );
} else {
  const found = Object.keys(FORBIDDEN_PLIST_KEYS).filter(
    (key) => introspected.plist[key] !== undefined,
  );
  for (const key of found) {
    problems.push(
      `Resolved Info.plist contains ${key} (${FORBIDDEN_PLIST_KEYS[key]}). The app does ` +
        "not use this, and an unused permission or background mode invites an App Review " +
        "rejection. Find the dependency or config plugin that adds it and remove or disable it.",
    );
  }
  if (!introspected.plist.NSLocationWhenInUseUsageDescription) {
    problems.push(
      "Resolved Info.plist is missing NSLocationWhenInUseUsageDescription.",
    );
  }
  const resolvedModes = introspected.plist.UIBackgroundModes;
  const extraModes = unexpectedBackgroundModes(resolvedModes);
  if (extraModes.length > 0) {
    problems.push(
      `Resolved Info.plist UIBackgroundModes includes ${extraModes.join(", ")}. Only ` +
        '"location" is used. Find the dependency or config plugin that adds it and remove it.',
    );
  }
  if (!Array.isArray(resolvedModes) || !resolvedModes.includes("location")) {
    problems.push(
      'Resolved Info.plist UIBackgroundModes is missing "location". Walks would stop ' +
        "recording when the phone locks.",
    );
  }
  if (found.length === 0 && extraModes.length === 0)
    notes.push(
      'Resolved Info.plist checked: no unused permission keys; background modes = ["location"].',
    );
}

// --- Report ----------------------------------------------------------------
console.log("Prayer Walk release preflight");
console.log(`  profile: ${profile ?? "local (no EAS_BUILD_PROFILE)"}`);
for (const note of notes) console.log(`  ${note}`);
for (const warning of warnings) console.warn(`  WARNING: ${warning}`);

if (problems.length > 0) {
  console.error("\nBlocking problems:");
  for (const problem of problems) console.error(`  - ${problem}`);
  console.error("");
  process.exit(1);
}

console.log("\nAll release checks passed.");
