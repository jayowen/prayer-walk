// Expo config plugin: keep "location" as the only iOS background mode.
//
// expo-task-manager's built-in plugin always adds the "fetch" background mode
// (for expo-background-fetch, which this app does not use). The walk only
// needs "location", added by the expo-location plugin, so drop anything else.
// An unused background mode invites an App Review rejection.
const { withInfoPlist } = require("expo/config-plugins");

const ALLOWED = ["location"];

module.exports = function withLocationBackgroundModeOnly(config) {
  return withInfoPlist(config, (cfg) => {
    const modes = Array.isArray(cfg.modResults.UIBackgroundModes)
      ? cfg.modResults.UIBackgroundModes
      : [];
    cfg.modResults.UIBackgroundModes = modes.filter((mode) =>
      ALLOWED.includes(mode),
    );
    return cfg;
  });
};
