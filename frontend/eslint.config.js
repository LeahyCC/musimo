// @ts-check
import babelParser from '@babel/eslint-parser'
import js from '@eslint/js'
import stylistic from '@stylistic/eslint-plugin'
import prettier from 'eslint-config-prettier'
import globals from 'globals'

export default [
  { ignores: ['dist'] },
  {
    // `public/theme-boot.js` runs in <head> before the module bundle, so it is a classic script
    // rather than a module and the TypeScript block below does not reach it.
    files: ['public/*.js'],
    ...js.configs.recommended,
    languageOptions: { sourceType: 'script', globals: globals.browser },
  },
  {
    files: ['**/*.{ts,tsx}'],
    ...js.configs.recommended,
    languageOptions: {
      parser: babelParser,
      parserOptions: {
        requireConfigFile: false,
        babelOptions: {
          presets: ['@babel/preset-typescript', ['@babel/preset-react', { runtime: 'automatic' }]],
        },
      },
      globals: { ...globals.browser, ...globals.node },
    },
    plugins: { '@stylistic': stylistic },
    rules: {
      // Types look like identifiers to core ESLint. tsc already checks both.
      'no-undef': 'off',
      'no-unused-vars': 'off',
      'no-nested-ternary': 'error',
      // Prettier does not insert blank lines. This does.
      '@stylistic/padding-line-between-statements': [
        'error',
        { blankLine: 'always', prev: 'function', next: '*' },
        { blankLine: 'always', prev: '*', next: 'function' },
        { blankLine: 'always', prev: 'multiline-block-like', next: 'multiline-block-like' },
        { blankLine: 'always', prev: 'multiline-expression', next: 'multiline-expression' },
        { blankLine: 'always', prev: 'function', next: 'multiline-expression' },
        { blankLine: 'always', prev: 'multiline-expression', next: ['function', 'return'] },
      ],
    },
  },
  {
    // Fixtures and specs build test data, where a ternary chain is the clearest way to write it.
    files: ['e2e/**/*.ts'],
    rules: { 'no-nested-ternary': 'off' },
  },
  {
    // Specs take `test` from e2e/test.ts, which takes the page's routes down before it closes.
    files: ['e2e/**/*.ts'],
    ignores: ['e2e/test.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@playwright/test',
              importNames: ['test'],
              message: "Import test from './test' instead.",
            },
          ],
        },
      ],
    },
  },
  prettier,
]
