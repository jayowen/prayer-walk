// Expo config. Static settings live in app.json; this file fills in everything
// that belongs to one church from lib/church-config/church.json (the single
// settings file in the repo root's lib/ folder):
//   - app name, slug, URL scheme, iOS bundle id, Android package
//   - Expo owner and EAS project id (left out while empty, so `eas init` can
//     link a new project and write them; copy them back into church.json)
//   - the API domain (extra.apiDomain), used when EXPO_PUBLIC_DOMAIN is unset
//   - splash and adaptive-icon background color
//   - the app name inside the location permission sentence
// The Google Maps key for Android builds comes from the EAS environment
// variable GOOGLE_MAPS_ANDROID_API_KEY (never committed). iOS uses Apple Maps
// and needs no key.
const church = require("../../lib/church-config/church.json");

function locationSentence(appName) {
  return (
    `${appName} uses your location during an active prayer walk, including while ` +
    "your screen is locked, to draw your route and mark the neighborhoods you pray " +
    "over. Location is never used when no walk is running."
  );
}

module.exports = ({ config }) => {
  const { app, api, brand } = church;

  const plugins = (config.plugins ?? []).map((entry) => {
    if (Array.isArray(entry) && entry[0] === "expo-location") {
      return [
        entry[0],
        { ...entry[1], locationWhenInUsePermission: locationSentence(app.name) },
      ];
    }
    return entry;
  });

  const extra = { ...(config.extra ?? {}), apiDomain: api.domain };
  if (app.easProjectId) {
    extra.eas = { ...(extra.eas ?? {}), projectId: app.easProjectId };
  }

  const android = {
    ...config.android,
    package: app.androidPackage,
    adaptiveIcon: {
      ...(config.android?.adaptiveIcon ?? {}),
      backgroundColor: brand.background,
    },
  };
  const mapsKey = process.env.GOOGLE_MAPS_ANDROID_API_KEY;
  if (mapsKey) {
    android.config = { ...(android.config ?? {}), googleMaps: { apiKey: mapsKey } };
  }

  const result = {
    ...config,
    name: app.name,
    slug: app.expoSlug,
    scheme: app.scheme,
    splash: { ...(config.splash ?? {}), backgroundColor: brand.background },
    ios: { ...config.ios, bundleIdentifier: app.iosBundleId },
    android,
    plugins,
    extra,
  };
  if (app.expoOwner) result.owner = app.expoOwner;
  return result;
};
