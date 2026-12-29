// What the app needs from Android beyond the settings in app.json.

const {existsSync, readFileSync} = require('node:fs');
const {join} = require('node:path');
const {
  AndroidConfig,
  withAndroidColors,
  withAndroidManifest,
  withAndroidStyles,
} = require('expo/config-plugins');

/** Dark until the first screen is there, instead of a white flash. */
const BACKGROUND = '#0B0F14';

/** Android allows only encrypted connections. A relay in the own network (ws://) has none,
 *  so an app that was made for one gets an exception. An app without an account gets it
 *  too, because its relay is only known after the setup. Messages are encrypted either way. */
function mayUseLocalRelay(projectRoot) {
  const file = join(projectRoot, 'src/config/app.config.json');
  return !existsSync(file) || JSON.parse(readFileSync(file, 'utf8')).relayUrl.startsWith('ws://');
}

module.exports = config => {
  config = withAndroidManifest(config, mod => {
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(mod.modResults);
    app.$['android:usesCleartextTraffic'] = String(mayUseLocalRelay(mod.modRequest.projectRoot));
    return mod;
  });
  config = withAndroidColors(config, mod => {
    mod.modResults = AndroidConfig.Colors.assignColorValue(mod.modResults, {
      name: 'window_background',
      value: BACKGROUND,
    });
    return mod;
  });
  return withAndroidStyles(config, mod => {
    mod.modResults = AndroidConfig.Styles.assignStylesValue(mod.modResults, {
      add: true,
      name: 'android:windowBackground',
      value: '@color/window_background',
      parent: AndroidConfig.Styles.getAppThemeGroup(),
    });
    return mod;
  });
};
