// Autolinking configuration. All native dependencies (op-sqlite, notifee,
// gesture-handler, async-storage, argon2, get-random-values, safe-area-context)
// are autolinked by default; no manual entries are required here.
module.exports = {
  project: {
    android: {
      sourceDir: './android',
    },
  },
};
