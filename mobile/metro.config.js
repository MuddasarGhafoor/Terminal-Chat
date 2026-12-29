const {join} = require('node:path');
const {getDefaultConfig} = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
const shared = join(__dirname, '..', 'shared');

// The code that the desktop app uses too is outside of this folder. What it imports
// comes from here.
config.watchFolders = [...config.watchFolders, shared];
config.resolver.nodeModulesPaths = [join(__dirname, 'node_modules')];
config.resolver.extraNodeModules = {...config.resolver.extraNodeModules, '@shared': shared};

module.exports = config;
