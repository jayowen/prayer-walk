// expo-audio ships two foreground services (media playback and microphone
// recording). This app only plays short recordings while it is open, so remove
// both services; Google Play would otherwise ask us to justify them.
const { withAndroidManifest } = require('expo/config-plugins');

const REMOVE = [
  'expo.modules.audio.service.AudioControlsService',
  'expo.modules.audio.service.AudioRecordingService',
];

module.exports = function withNoAudioServices(config) {
  return withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;
    manifest.$['xmlns:tools'] = manifest.$['xmlns:tools'] || 'http://schemas.android.com/tools';
    const app = manifest.application[0];
    app.service = (app.service || []).filter((s) => !REMOVE.includes(s.$['android:name']));
    for (const name of REMOVE) {
      app.service.push({ $: { 'android:name': name, 'tools:node': 'remove' } });
    }
    return cfg;
  });
};
