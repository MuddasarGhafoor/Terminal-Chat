/**
 * TerminalChat mobile entry point.
 *
 * `react-native-get-random-values` comes first: it installs a WebCrypto
 * `getRandomValues` polyfill that the @noble crypto libraries rely on, so it MUST
 * run before any crypto code loads.
 */
import 'react-native-get-random-values';

import {AppRegistry} from 'react-native';
import App from './src/App';
import {name as appName} from './app.json';

AppRegistry.registerComponent(appName, () => App);
