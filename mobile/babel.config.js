module.exports = {
  presets: ['module:@react-native/babel-preset'],
  plugins: [
    [
      'module-resolver',
      {
        root: ['./src'],
        alias: {
          // Mirror the desktop "@shared" alias so both clients import shared
          // protocol/message logic the same way.
          '@shared': '../shared',
        },
        extensions: ['.ts', '.tsx', '.js', '.jsx', '.json'],
      },
    ],
    // react-native-reanimated is not used; gesture-handler needs no plugin.
  ],
};
