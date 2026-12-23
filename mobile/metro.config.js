const path = require('path');
const {getDefaultConfig, mergeConfig} = require('@react-native/metro-config');

const projectRoot = __dirname;
// The shared package lives outside the mobile project root, so Metro must watch
// it and be allowed to resolve modules from the monorepo root.
const sharedRoot = path.resolve(projectRoot, '..', 'shared');
const monorepoRoot = path.resolve(projectRoot, '..');

/**
 * @type {import('@react-native/metro-config').MetroConfig}
 */
const config = {
  watchFolders: [sharedRoot],
  resolver: {
    // Prefer the mobile project's node_modules, then fall back to the monorepo.
    nodeModulesPaths: [
      path.resolve(projectRoot, 'node_modules'),
      path.resolve(monorepoRoot, 'node_modules'),
    ],
    extraNodeModules: {
      '@shared': sharedRoot,
    },
  },
};

module.exports = mergeConfig(getDefaultConfig(projectRoot), config);
