// What the app needs from Android beyond the settings in app.json.

const {existsSync, readFileSync, writeFileSync} = require('node:fs');
const {join} = require('node:path');
const {
  AndroidConfig,
  withAndroidColors,
  withAndroidManifest,
  withAndroidStyles,
  withGradleProperties,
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

const SIGNING = 'android.injected.signing.';

/** The settings that sign the app with the own key, see scripts/signing-key.mjs. Without the
 *  key the app gets the signature that every app from this template has. */
function signingSettings({projectRoot, platformProjectRoot}) {
  const file = join(projectRoot, 'signing-key.json');
  if (!existsSync(file)) return [];
  const {alias, password, keystore} = JSON.parse(readFileSync(file, 'utf8'));
  const store = join(platformProjectRoot, 'app', 'release.keystore');
  writeFileSync(store, keystore, 'base64');
  return Object.entries({
    'store.file': store.replaceAll('\\', '/'),
    'store.password': password,
    'key.alias': alias,
    'key.password': password,
  }).map(([name, value]) => ({type: 'property', key: SIGNING + name, value}));
}

module.exports = config => {
  config = withGradleProperties(config, mod => {
    mod.modResults = [
      ...mod.modResults.filter(({key}) => !key?.startsWith(SIGNING)),
      ...signingSettings(mod.modRequest),
    ];
    return mod;
  });
  config = withAndroidManifest(config, mod => {
    // Up to Android 9 an app needs it to use the camera. The libraries ask for it on newer
    // ones too, where it does nothing.
    mod.modResults = AndroidConfig.Manifest.ensureToolsAvailable(mod.modResults);
    const {manifest} = mod.modResults;
    const name = 'android.permission.WRITE_EXTERNAL_STORAGE';
    manifest['uses-permission'] = [
      ...(manifest['uses-permission'] ?? []).filter(({$}) => $['android:name'] !== name),
      {$: {'android:name': name, 'android:maxSdkVersion': '28', 'tools:replace': 'android:maxSdkVersion'}},
    ];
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
