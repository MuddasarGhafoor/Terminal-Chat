const {defineConfig} = require('eslint/config');
const expo = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expo,
  {
    rules: {
      '@typescript-eslint/array-type': 'off',
      // TypeScript checks this, and knows more about the libraries.
      'import/namespace': 'off',
      // Following what the core or the list tells is what most effects here are for.
      'react-hooks/set-state-in-effect': 'off',
    },
  },
  {ignores: ['android/*', 'dist/*', 'node_modules/*']},
]);
