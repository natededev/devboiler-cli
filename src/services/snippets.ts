/**
 * String generators shared by `devboiler create` (FeatureService) and
 * `devboiler add` (src/features/). Extracted verbatim from FeatureService so
 * both flows emit byte-identical files and there is a single source of truth.
 */

/**
 * Insert an import statement after the last existing import in a TypeScript
 * source string. Falls back to prepending when no imports exist.
 */
export function addImportToSource(
  config: string,
  importStatement: string
): string {
  const lastImportIndex = config.lastIndexOf('import ');
  if (lastImportIndex === -1) {
    return importStatement + config;
  }
  const afterImportEnd = config.indexOf('\n', lastImportIndex);
  return (
    config.slice(0, afterImportEnd + 1) +
    importStatement +
    config.slice(afterImportEnd + 1)
  );
}

/**
 * Tailwind CSS v4 entry point: a single native import directive.
 */
export function getTailwindCss(): string {
  return `@import "tailwindcss";
`;
}

/**
 * Typed Zustand example store written to src/store/counterStore.ts.
 */
export function getCounterStore(): string {
  return `import { create } from 'zustand';

interface CounterStore {
  count: number;
  increment: () => void;
  decrement: () => void;
  reset: () => void;
}

export const useCounterStore = create<CounterStore>((set) => ({
  count: 0,
  increment: () => set((state) => ({ count: state.count + 1 })),
  decrement: () => set((state) => ({ count: state.count - 1 })),
  reset: () => set({ count: 0 }),
}));
`;
}

/**
 * ESLint flat config that re-exports a base config with eslint-config-prettier
 * appended, so Prettier handles formatting.
 *
 * @param baseImportPath module specifier of the preserved config, e.g.
 *   './eslint.config.base.js'
 */
export function getPrettierMergedEslintConfig(
  baseImportPath = './eslint.config.base.js'
): string {
  return `import baseConfig from '${baseImportPath}'
import eslintConfigPrettier from 'eslint-config-prettier'

export default [
  ...(Array.isArray(baseConfig) ? baseConfig : [baseConfig]),
  eslintConfigPrettier,
]
`;
}

/**
 * Standalone ESLint flat config mirroring create-vite's react-ts template
 * (with eslint-config-prettier appended). Only used as a defensive fallback
 * when the scaffolded template shipped without an eslint.config.js.
 */
export function getEslintFlatConfig(): string {
  return `import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'
import eslintConfigPrettier from 'eslint-config-prettier'

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      globals: globals.browser,
    },
  },
  eslintConfigPrettier,
])
`;
}

/**
 * Prettier configuration written to .prettierrc.
 */
export function getPrettierConfig(): string {
  return `{
  "semi": true,
  "trailingComma": "es5",
  "singleQuote": true,
  "printWidth": 80,
  "tabWidth": 2,
  "useTabs": false,
  "bracketSpacing": true,
  "arrowParens": "always",
  "endOfLine": "lf"
}
`;
}
