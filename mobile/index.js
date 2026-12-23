/**
 * TerminalChat mobile entry point.
 *
 * The order of these imports matters:
 *  1. `react-native-get-random-values` installs a WebCrypto `getRandomValues`
 *     polyfill that the @noble crypto libraries rely on. It MUST run before any
 *     crypto code loads.
 *  2. `react-native-gesture-handler` must be imported at the very top of the app
 *     for the two-finger secret gesture to work reliably.
 */
import 'react-native-get-random-values';
import 'react-native-gesture-handler';

import {AppRegistry} from 'react-native';
import App from './src/App';
import {name as appName} from './app.json';

AppRegistry.registerComponent(appName, () => App);
