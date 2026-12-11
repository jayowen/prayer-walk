// Google Play treats portrait-only apps as needing a portrait screen, and the
// Wi-Fi state permission some libraries add as needing Wi-Fi hardware. Both
// keep the app off devices it would run fine on (tablets, Chromebooks, phones
// without Wi-Fi). Declare both features as optional. The app still opens in
// portrait: that comes from "orientation" in app.json, not from these entries.
const { withAndroidManifest } = require('expo/config-plugins');

const OPTIONAL = ['android.hardware.screen.portrait', 'android.hardware.wifi'];

module.exports = function withOptionalHardwareFeatures(config) {
  return withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;
    manifest.$['xmlns:tools'] = manifest.$['xmlns:tools'] || 'http://schemas.android.com/tools';
    const features = (manifest['uses-feature'] || []).filter(
      (f) => !OPTIONAL.includes(f.$['android:name']),
    );
    for (const name of OPTIONAL) {
      features.push({
        $: { 'android:name': name, 'android:required': 'false', 'tools:replace': 'android:required' },
      });
    }
    manifest['uses-feature'] = features;
    return cfg;
  });
};
