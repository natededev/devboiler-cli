import fs from 'fs-extra';
import path from 'path';
import { execFileSync } from 'node:child_process';
import type { PackageManager } from '../types/index.js';
import type { PackageJsonData, ProjectContext } from './types.js';

/**
 * Lockfiles that identify the package manager, in the order the CLI checks
 * them. The first match wins; npm is the fallback when none exist.
 */
export const LOCKFILE_MANAGERS: ReadonlyArray<{
  file: string;
  manager: PackageManager;
}> = [
  { file: 'package-lock.json', manager: 'npm' },
  { file: 'pnpm-lock.yaml', manager: 'pnpm' },
  { file: 'yarn.lock', manager: 'yarn' },
];

/**
 * Names of lockfiles whose content the installer rewrites. They are backed up
 * so a failed run can restore them.
 */
export const LOCKFILES = LOCKFILE_MANAGERS.map((entry) => entry.file);

/**
 * The lockfile DevBoiler expects for a package manager. Used by
 * `devboiler doctor` to say which file it detected the manager from.
 */
export function lockfileFor(manager: PackageManager): string | undefined {
  return LOCKFILE_MANAGERS.find((entry) => entry.manager === manager)?.file;
}

/**
 * Detect the project's package manager from its lockfile, falling back to npm.
 */
export async function detectPackageManager(
  projectRoot: string
): Promise<PackageManager> {
  for (const entry of LOCKFILE_MANAGERS) {
    if (await fs.pathExists(path.join(projectRoot, entry.file))) {
      return entry.manager;
    }
  }
  return 'npm';
}

/**
 * A project qualifies for `devboiler add` when it has a package.json that
 * lists react and vite (in dependencies or devDependencies).
 */
export function isViteReactProject(packageJson: PackageJsonData): boolean {
  const all = {
    ...(packageJson.dependencies ?? {}),
    ...(packageJson.devDependencies ?? {}),
  };
  return 'react' in all && 'vite' in all;
}

/**
 * Read package.json. Returns null when the file is missing or not valid JSON.
 */
export async function readPackageJson(
  projectRoot: string
): Promise<{ data: PackageJsonData; raw: string } | null> {
  const packageJsonPath = path.join(projectRoot, 'package.json');
  if (!(await fs.pathExists(packageJsonPath))) {
    return null;
  }
  try {
    const raw = await fs.readFile(packageJsonPath, 'utf-8');
    return { data: JSON.parse(raw) as PackageJsonData, raw };
  } catch {
    return null;
  }
}

/**
 * Build the read-only project context used for planning.
 */
export async function loadProjectContext(
  projectRoot: string,
  options: { packageManager?: PackageManager; skipInstall?: boolean } = {}
): Promise<ProjectContext> {
  const packageJson = await readPackageJson(projectRoot);
  if (!packageJson) {
    throw new Error(`No readable package.json found in ${projectRoot}`);
  }

  const packageManager =
    options.packageManager ?? (await detectPackageManager(projectRoot));

  return {
    root: projectRoot,
    packageManager,
    skipInstall: options.skipInstall === true,
    packageJson: packageJson.data,
    packageJsonRaw: packageJson.raw,
  };
}

/**
 * A CSS file imported by the entry point. Paths are project-relative and use
 * forward slashes so previews are platform independent.
 */
export interface MainCssFile {
  /** Project-relative path, e.g. "src/index.css". */
  path: string;
  /** Current content (empty string when the file does not exist yet). */
  content: string;
  exists: boolean;
}

const CSS_IMPORT_PATTERNS = [
  /import\s+['"]([^'"]+\.(?:css|scss|sass|less))['"]/g,
  /import\s+[^'"]*?from\s+['"]([^'"]+\.(?:css|scss|sass|less))['"]/g,
];

/**
 * Find the stylesheet imported by src/main.tsx. Relative imports only —
 * imports from node_modules (e.g. "some-lib/style.css") are ignored.
 */
export async function findMainCssFile(
  projectRoot: string
): Promise<MainCssFile | undefined> {
  const mainCandidates = ['src/main.tsx', 'src/main.jsx'];
  const mainPath = await firstExisting(projectRoot, mainCandidates);
  if (!mainPath) {
    return undefined;
  }

  const source = await fs.readFile(path.join(projectRoot, mainPath), 'utf-8');
  for (const pattern of CSS_IMPORT_PATTERNS) {
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(source)) !== null) {
      const specifier = match[1];
      if (!specifier || !specifier.startsWith('.')) {
        continue;
      }
      const absolute = path.resolve(
        projectRoot,
        path.posix.dirname(mainPath),
        specifier
      );
      if (await fs.pathExists(absolute)) {
        const relative = toPosix(path.relative(projectRoot, absolute));
        return {
          path: relative,
          content: await fs.readFile(absolute, 'utf-8'),
          exists: true,
        };
      }
    }
  }

  return undefined;
}

/**
 * Locate the entry stylesheet for a project without assuming create-vite's
 * layout: prefer the file main.tsx imports, then an existing src/index.css.
 */
export async function locateStylesheet(
  projectRoot: string
): Promise<MainCssFile> {
  const imported = await findMainCssFile(projectRoot);
  if (imported) {
    return imported;
  }

  const fallbackPath = path.join(projectRoot, 'src', 'index.css');
  if (await fs.pathExists(fallbackPath)) {
    return {
      path: 'src/index.css',
      content: await fs.readFile(fallbackPath, 'utf-8'),
      exists: true,
    };
  }

  return { path: 'src/index.css', content: '', exists: false };
}

/**
 * Whether src/main.tsx imports any stylesheet.
 */
export async function mainImportsStylesheet(
  projectRoot: string
): Promise<boolean> {
  return (await findMainCssFile(projectRoot)) !== undefined;
}

/**
 * Vite config files DevBoiler reads, in the order they are checked. `add` only
 * ever writes `vite.config.ts`, but a project may store its config in any of
 * these names, so read-only detection looks at all of them.
 */
export const VITE_CONFIG_CANDIDATES = [
  'vite.config.ts',
  'vite.config.mts',
  'vite.config.js',
  'vite.config.mjs',
] as const;

/**
 * A Vite config that exists, with its project-relative (posix) path.
 */
export interface ViteConfigFile {
  path: string;
  content: string;
}

/**
 * Read the first Vite config file that exists. Returns null when the project
 * has none. Read errors (EACCES, a directory in its place, ...) are allowed to
 * propagate so callers can report "could not check" instead of guessing.
 */
export async function findViteConfig(
  projectRoot: string
): Promise<ViteConfigFile | null> {
  for (const candidate of VITE_CONFIG_CANDIDATES) {
    const absolute = path.join(projectRoot, candidate);
    if (await fs.pathExists(absolute)) {
      return {
        path: candidate,
        content: await fs.readFile(absolute, 'utf-8'),
      };
    }
  }
  return null;
}

/**
 * Whether the folder is a git repository (work tree).
 */
export function isGitRepository(projectRoot: string): boolean {
  try {
    const output = execFileSync('git', ['rev-parse', '--is-inside-work-tree'], {
      cwd: projectRoot,
      stdio: 'pipe',
      encoding: 'utf-8',
    });
    return output.trim() === 'true';
  } catch {
    return false;
  }
}

/**
 * Number of changed paths in the repository (0 when clean). Returns null
 * when git cannot report the status.
 */
export function countUncommittedChanges(projectRoot: string): number | null {
  try {
    const output = execFileSync('git', ['status', '--porcelain'], {
      cwd: projectRoot,
      stdio: 'pipe',
      encoding: 'utf-8',
    });
    return output
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0).length;
  } catch {
    return null;
  }
}

/**
 * Path helper: convert Windows separators to forward slashes.
 */
export function toPosix(filePath: string): string {
  return filePath.split(path.sep).join('/');
}

async function firstExisting(
  projectRoot: string,
  candidates: string[]
): Promise<string | undefined> {
  for (const candidate of candidates) {
    if (await fs.pathExists(path.join(projectRoot, candidate))) {
      return candidate;
    }
  }
  return undefined;
}
