module.exports = {
  root: true,
  extends: '@react-native',
  rules: {
    // The shared alias is resolved by babel/metro, not eslint-plugin-import.
    'import/no-unresolved': 'off',
  },
};
