import eslintConfigXoReact from 'eslint-config-xo-react'

/**
@type {import('xo').FlatXoConfig}
*/
const xoConfig = [
  {
    ignores: ['dist', 'assets', '**/*.md'],
  },
  ...eslintConfigXoReact({ space: true }),
  {
    // Prettier formats the code (see `yarn lint`), so xo only checks logic.
    prettier: 'compat',
    space: true,
    semicolon: false,
    rules: {
      'unicorn/filename-case': 'off',
      '@stylistic/no-mixed-operators': 'off',
      '@stylistic/jsx-tag-spacing': 'off',
      'unicorn/consistent-boolean-name': 'off',
      'unicorn/consistent-class-member-order': 'off',
      // Tests are written in src/test and run from dist/test.
      'ava/no-ignored-test-files': 'off',
      // The keyboard is a fixed grid, so a cell's index is its identity.
      '@eslint-react/no-array-index-key': 'off',
    },
  },
  {
    // The input handler and the keyboard layout are long but flat.
    files: ['src/app.tsx', 'src/components/keyboard.tsx'],
    rules: { complexity: ['error', 30] },
  },
  {
    // The note generator is plain math on a byte buffer.
    files: ['scripts/**'],
    rules: { 'no-bitwise': 'off' },
  },
]

export default xoConfig
