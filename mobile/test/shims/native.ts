// Everything else from Expo and React Native that the core talks to. It only remembers
// what was asked for.
export const asked: string[] = [];
const does = (what: string) => async () => void asked.push(what);

// expo-notifications
export const AndroidImportance = {HIGH: 6};
export const AndroidNotificationVisibility = {PRIVATE: 2};
export const setNotificationHandler = () => undefined;
export const setNotificationChannelAsync = async () => null;
export const requestPermissionsAsync = async () => ({granted: true});
export const scheduleNotificationAsync = does('notification');
export const dismissNotificationAsync = does('notification gone');

// expo-screen-capture
export const preventScreenCaptureAsync = does('hide screen');
export const allowScreenCaptureAsync = does('show screen');

// expo-intent-launcher, react-native, expo
export const startActivityAsync = does('open file');
export const Linking = {openURL: does('open link')};
export const requireOptionalNativeModule = () => null;
export class NativeModule {}
