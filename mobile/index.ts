// `react-native-get-random-values` comes first: the @noble libraries need the
// `getRandomValues` it installs, so it must be there before any crypto code loads.
import 'react-native-get-random-values';

import {registerRootComponent} from 'expo';
import {AppRegistry} from 'react-native';

import App from './src/App';
import {api} from './src/core/api';
import {BACKGROUND_TASK} from './src/core/background';

// Also when Android starts the app without a window, to receive messages.
void api.start();

// It never ends: the service of the app stops it when it is no longer needed.
AppRegistry.registerHeadlessTask(BACKGROUND_TASK, () => () => new Promise<void>(() => undefined));

registerRootComponent(App);
