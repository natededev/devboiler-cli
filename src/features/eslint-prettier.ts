import fs from 'fs-extra';
import path from 'path';
import {
  getPrettierConfig,
  getPrettierMergedEslintConfig,
} from '../services/snippets.js';
import { createPlan } from './types.js';
import type {
  FeatureDefinition,
  FeaturePlan,
  FeaturePresence,
  PlannedFileModify,
  ProjectContext,
} from './types.js';

const PACKAGES = ['prettier', 'eslint-config-prettier'];

/** ESLint flat configs the add flow is willing to wrap. */
const ESLINT_CONFIG_CANDIDATES = [
  'eslint.config.js',
  'eslint.config.mjs',
  'eslint.config.ts',
];

/** Prettier config files that make `.prettierrc` unnecessary. */
const PRETTIER_CONFIG_CANDIDATES = [
  '.prettierrc',
  '.prettierrc.json',
  '.prettierrc.yml',
  '.prettierrc.yaml',
  '.prettierrc.jsonc',
  '.prettierrc.js',
  '.prettierrc.cjs',
  'prettier.config.js',
  'prettier.config.mjs',
];

function dependencyNames(project: ProjectContext): Record<string, string> {
  return {
    ...(project.packageJson.dependencies ?? {}),
    ...(project.packageJson.devDependencies ?? {}),
  };
}

async function firstExisting(
  project: ProjectContext,
  candidates: string[]
): Promise<string | undefined> {
  for (const candidate of candidates) {
    if (await fs.pathExists(path.join(project.root, candidate))) {
      return candidate;
    }
  }
  return undefined;
}

/**
 * The module specifier the wrapper config imports. TypeScript configs are
 * imported without an extension so tsc keeps accepting the file.
 */
export function baseConfigImportPath(configFile: string): string {
  const extension = path.posix.extname(configFile);
  const baseName = `eslint.config.base${extension}`;
  return extension === '.ts' ? './eslint.config.base' : `./${baseName}`;
}

/**
 * Name of the preserved config, e.g. `eslint.config.base.mjs`.
 */
export function baseConfigFileName(configFile: string): string {
  return `eslint.config.base${path.posix.extname(configFile)}`;
}

/**
 * Add the `format` script to package.json, returning the planned modification.
 */
export function planFormatScript(
  project: ProjectContext
): PlannedFileModify | undefined {
  const scripts = project.packageJson.scripts ?? {};
  if (scripts.format) {
    return undefined;
  }

  const after = `${JSON.stringify(
    { ...project.packageJson, scripts: { ...scripts, format: 'prettier --write .' } },
    null,
    2
  )}\n`;

  if (after === project.packageJsonRaw) {
    return undefined;
  }

  return { path: 'package.json', before: project.packageJsonRaw, after };
}

async function detect(project: ProjectContext): Promise<FeaturePresence> {
  const dependencies = dependencyNames(project);
  const missing = PACKAGES.filter((pkg) => !(pkg in dependencies));
  if (missing.length === 0) {
    return {
      present: true,
      detail: 'prettier and eslint-config-prettier are already in package.json',
    };
  }

  return {
    present: false,
    detail: `Missing: ${missing.join(', ')}`,
  };
}

async function plan(project: ProjectContext): Promise<FeaturePlan> {
  const result = createPlan(eslintPrettierFeature);
  const dependencies = dependencyNames(project);
  result.packages = PACKAGES.filter((name) => !(name in dependencies)).map(
    (name) => ({ name, dev: true })
  );

  // 1. .prettierrc (only when no Prettier config exists at all)
  const existingPrettierConfig = await firstExisting(
    project,
    PRETTIER_CONFIG_CANDIDATES
  );
  if (!existingPrettierConfig) {
    result.creates.push({
      path: '.prettierrc',
      content: getPrettierConfig(),
    });
  }

  // 2. format script in package.json
  const formatScript = planFormatScript(project);
  if (formatScript) {
    result.modifies.push(formatScript);
  }

  // 3. ESLint flat config — preserve the original and layer Prettier on top
  const eslintConfig = await firstExisting(project, ESLINT_CONFIG_CANDIDATES);
  if (!eslintConfig) {
    result.notes.push(
      'No eslint.config.js/mjs/ts found, so ESLint is not set up in this project.',
      'Prettier and eslint-config-prettier were added, but no ESLint config was modified.',
      'If you add a flat config later, append eslintConfigPrettier to its exported array.'
    );
  } else {
    const eslintConfigPath = path.join(project.root, eslintConfig);
    const before = await fs.readFile(eslintConfigPath, 'utf-8');
    const baseFile = baseConfigFileName(eslintConfig);

    if (before.includes('eslint-config-prettier')) {
      result.notes.push(`${eslintConfig} already uses eslint-config-prettier.`);
    } else if (!/export\s+default/.test(before)) {
      result.notes.push(
        `Could not parse ${eslintConfig} (no "export default" found), so it was left untouched.`,
        'Add eslintConfigPrettier to the exported array by hand:',
        "  import eslintConfigPrettier from 'eslint-config-prettier';"
      );
    } else if (await fs.pathExists(path.join(project.root, baseFile))) {
      result.notes.push(
        `${baseFile} already exists, so ${eslintConfig} was left untouched.`,
        'Append eslintConfigPrettier to your ESLint config by hand.'
      );
    } else {
      result.creates.push({ path: baseFile, content: before });
      result.modifies.push({
        path: eslintConfig,
        before,
        after: getPrettierMergedEslintConfig(baseConfigImportPath(eslintConfig)),
      });
    }
  }

  return result;
}

export const eslintPrettierFeature: FeatureDefinition = {
  id: 'eslint-prettier',
  label: 'ESLint & Prettier',
  summary:
    'Prettier config, format script, and eslint-config-prettier layered on a flat config',
  detect,
  plan,
};
