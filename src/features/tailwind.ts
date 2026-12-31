import fs from 'fs-extra';
import path from 'path';
import { addImportToSource, getTailwindCss } from '../services/snippets.js';
import { createPlan } from './types.js';
import type {
  FeatureDefinition,
  FeaturePlan,
  FeaturePresence,
  PackageJsonData,
  ProjectContext,
} from './types.js';
import {
  findViteConfig,
  locateStylesheet,
  mainImportsStylesheet,
} from './project.js';

const PACKAGES = ['tailwindcss', '@tailwindcss/vite'];

/**
 * Result of patching vite.config.ts with the Tailwind plugin.
 */
export interface VitePatchResult {
  changed: boolean;
  content: string;
  /** Populated when the config does not match the expected shape. */
  reason?: string;
}

/**
 * Add `import tailwindcss from '@tailwindcss/vite'` and `tailwindcss()` to a
 * Vite config. Only the canonical `plugins: [...]` shape is handled — when the
 * config differs, nothing is changed and the caller prints manual steps.
 */
export function injectTailwindPlugin(config: string): VitePatchResult {
  if (config.includes('@tailwindcss/vite')) {
    return { changed: false, content: config, reason: 'already configured' };
  }

  const pluginsPattern = /plugins:\s*\[([^\]]*)\]/s;
  const match = pluginsPattern.exec(config);
  if (!match) {
    return {
      changed: false,
      content: config,
      reason: 'no "plugins: [...]" array found',
    };
  }
  if (match[1]?.includes('[')) {
    return {
      changed: false,
      content: config,
      reason: 'the plugins array contains nested brackets',
    };
  }

  const withImport = addImportToSource(
    config,
    "import tailwindcss from '@tailwindcss/vite';\n"
  );

  const content = withImport.replace(
    pluginsPattern,
    (_match: string, inner: string) => {
      const plugins = inner
        .split(',')
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0);
      if (plugins.some((entry) => entry.startsWith('tailwindcss('))) {
        return _match;
      }
      plugins.unshift('tailwindcss()');
      return `plugins: [${plugins.join(', ')}]`;
    }
  );

  return { changed: content !== config, content };
}

function hasTailwindPackage(project: ProjectContext): string | undefined {
  return findInstalledTailwindPackage(project.packageJson);
}

/**
 * Tailwind package that is listed in package.json — `tailwindcss` or the
 * native Vite plugin — or undefined when Tailwind is not installed.
 *
 * Shared with `devboiler doctor`, which has to tell "Tailwind is not used"
 * apart from "Tailwind is used but not wired up".
 */
export function findInstalledTailwindPackage(
  packageJson: PackageJsonData
): string | undefined {
  const all = {
    ...(packageJson.dependencies ?? {}),
    ...(packageJson.devDependencies ?? {}),
  };
  return PACKAGES.find((pkg) => pkg in all);
}

async function detect(
  project: ProjectContext
): Promise<FeaturePresence> {
  const installed = hasTailwindPackage(project);
  if (installed) {
    return {
      present: true,
      detail: `${installed} is already listed in package.json`,
    };
  }

  const viteConfig = await findViteConfig(project.root);
  if (viteConfig && viteConfig.content.includes('@tailwindcss/vite')) {
    return {
      present: true,
      detail: `${viteConfig.path} already registers @tailwindcss/vite`,
    };
  }

  return { present: false, detail: 'Tailwind CSS is not configured' };
}

async function plan(project: ProjectContext): Promise<FeaturePlan> {
  const result = createPlan(tailwindFeature);
  result.packages = PACKAGES.map((name) => ({ name, dev: true }));

  // 1. vite.config.ts — native plugin registration
  const viteConfigPath = path.join(project.root, 'vite.config.ts');
  if (await fs.pathExists(viteConfigPath)) {
    const before = await fs.readFile(viteConfigPath, 'utf-8');
    const patch = injectTailwindPlugin(before);
    if (patch.changed) {
      result.modifies.push({
        path: 'vite.config.ts',
        before,
        after: patch.content,
      });
    } else if (!before.includes('@tailwindcss/vite')) {
      result.notes.push(
        `Could not update vite.config.ts automatically (${patch.reason}).`,
        'Add the plugin by hand:',
        "  import tailwindcss from '@tailwindcss/vite';",
        '  export default defineConfig({ plugins: [tailwindcss(), react()] })'
      );
    }
  } else {
    result.notes.push(
      'No vite.config.ts found, so add the plugin by hand:',
      "  import tailwindcss from '@tailwindcss/vite';",
      '  export default defineConfig({ plugins: [tailwindcss(), react()] })'
    );
  }

  // 2. Entry stylesheet — prepend the Tailwind import
  const css = await locateStylesheet(project.root);
  const alreadyImported = /@import\s+["']tailwindcss["']/.test(css.content);
  if (!alreadyImported) {
    if (css.exists) {
      result.modifies.push({
        path: css.path,
        before: css.content,
        after: `${getTailwindCss()}${css.content}`,
      });
    } else {
      result.creates.push({ path: css.path, content: getTailwindCss() });
    }
  }

  // 3. If main.tsx imports no stylesheet, the user has to wire it up
  if (!(await mainImportsStylesheet(project.root))) {
    result.notes.push(
      `src/main.tsx does not import a stylesheet. ${css.exists ? `Make sure it imports './${css.path.replace(/^src\//, '')}'.` : `Add: import './${css.path.replace(/^src\//, '')}';`}`
    );
  }

  return result;
}

export const tailwindFeature: FeatureDefinition = {
  id: 'tailwind',
  label: 'Tailwind CSS',
  summary: 'Tailwind CSS v4 via the native @tailwindcss/vite plugin',
  detect,
  plan,
};
