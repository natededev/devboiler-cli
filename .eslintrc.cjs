module.exports = {
  root: true,
  env: {
    node: true,
    es2022: true,
  },
  parser: '@typescript-eslint/parser',
  parserOptions: {
    ecmaVersion: 2022,
    sourceType: 'module',
    project: './tsconfig.json',
  },
  plugins: ['@typescript-eslint'],
  extends: [
    'eslint:recommended',
    'plugin:@typescript-eslint/recommended',
    'plugin:@typescript-eslint/strict',
  ],
  rules: {
    '@typescript-eslint/no-explicit-any': 'warn',
    '@typescript-eslint/no-unused-vars': [
      'error',
      { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
    ],
    '@typescript-eslint/consistent-type-imports': [
      'error',
      { prefer: 'type-imports' },
    ],
    '@typescript-eslint/no-floating-promises': 'error',
    '@typescript-eslint/no-misused-promises': 'error',
    'no-console': 'off',
    'curly': ['error', 'all'],
    'eqeqeq': ['error', 'always'],
  },
  ignorePatterns: ['dist', 'node_modules', '*.js'],
  overrides: [
    {
      files: ['*.ts'],
    },
    {
      // Test files are excluded from tsconfig.json (they are not part of the
      // compiled output), so type-aware linting cannot resolve them. Disable
      // the type-checked rules for tests only; production code keeps them.
      files: ['src/**/*.test.ts'],
      extends: ['plugin:@typescript-eslint/disable-type-checked'],
    },
    {
      // Tooling files outside the tsconfig project (the lint config itself,
      // plain-JS scripts, and the vitest config) would fail typed linting
      // with "that TSConfig does not include this file". Keep parsing them,
      // but drop the type-checked layer, which requires parserOptions.project.
      files: ['**/*.cjs', '**/*.mjs', 'vitest.config.ts'],
      extends: ['plugin:@typescript-eslint/disable-type-checked'],
    },
  ],
};