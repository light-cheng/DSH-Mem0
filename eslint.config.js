// Lint for mistakes the syntax check (`npm run check`) cannot see: names
// that are not defined, duplicate keys, unreachable code, and hooks called
// out of order in the settings page (React error #310 shipped once). It is
// not a style check; formatting is left as it is.
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'

const correctness = {
  'no-undef': 'error',
  'no-dupe-keys': 'error',
  'no-dupe-class-members': 'error',
  'no-dupe-else-if': 'error',
  'no-duplicate-case': 'error',
  'no-unreachable': 'error',
  'no-const-assign': 'error',
  'no-self-assign': 'error',
  'no-self-compare': 'error',
  'no-unsafe-finally': 'error',
  'no-unsafe-negation': 'error',
  'use-isnan': 'error',
  'valid-typeof': 'error',
  'no-import-assign': 'error',
  'no-func-assign': 'error',
  'no-compare-neg-zero': 'error',
  'no-cond-assign': ['error', 'except-parens'],
  'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none', ignoreRestSiblings: true, varsIgnorePattern: '^_' }],
}

export default [
  { ignores: ['vendor/**', 'node_modules/**', 'lib/mem0-upstream.generated.js'] },
  {
    files: ['**/*.js', '**/*.mjs'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.node },
    },
    linterOptions: { reportUnusedDisableDirectives: 'off' },
    rules: correctness,
  },
  {
    // The settings page runs in the DSH client: browser globals, and React
    // through `require('react')` with `h = React.createElement`.
    files: ['client.js'],
    languageOptions: { globals: { ...globals.browser, require: 'readonly' } },
    plugins: { 'react-hooks': reactHooks },
    rules: { 'react-hooks/rules-of-hooks': 'error' },
  },
]
