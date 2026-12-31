import spawn from 'cross-spawn';
import { trackChildProcess, logger } from '../utils/index.js';
import type { PackageManager } from '../types/index.js';

/**
 * Service for scaffolding Vite projects
 * Spawns the official Vite create command with the react-ts template
 *
 * Every external command is spawned through cross-spawn, which resolves the
 * Windows `.cmd`/`.exe` shims itself instead of handing the arguments to a
 * shell. That keeps paths and project names containing spaces or special
 * characters intact and avoids Node's DEP0190 warning about passing args to a
 * child process with `shell: true`.
 *
 * Uses --no-interactive flag to prevent create-vite from:
 * - Prompting to install dependencies
 * - Auto-starting the dev server
 *
 * DevBoiler handles all installation and configuration after scaffolding completes.
 */

/**
 * create-vite release DevBoiler scaffolds with.
 *
 * Pinned deliberately: `create-vite@latest` moves under our feet and has
 * broken the generated project more than once. 9.4.2 is the release line this
 * branch is validated against (React 19 + Vite 8 templates, ESLint 10 when
 * `--eslint` is passed). Bump it only after running `npm test` and
 * `npm run test:e2e` against the candidate.
 *
 * Override for testing with the DEVBOILER_CREATE_VITE environment variable
 * (any dist-tag or version, e.g. `latest`).
 */
export const PINNED_CREATE_VITE_VERSION = '9.4.2';

/**
 * A plain release version: `9.4.2`, `v9.4.2`, `9.4.2-beta.1`, `9.4.2+build.7`.
 */
const PLAIN_VERSION_PATTERN =
  /^v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

/**
 * An npm dist-tag: `latest`, `next`, `beta`, `rc-1`. Tags never start with a
 * digit, so a partial version such as `9.4` is rejected instead of being
 * mistaken for one.
 */
const DIST_TAG_PATTERN = /^[a-zA-Z][a-zA-Z0-9._-]*$/;

/**
 * Validate a DEVBOILER_CREATE_VITE selector.
 *
 * Accepts a plain version or an npm dist-tag and nothing else — the value is
 * passed to `create-vite@<selector>`, so anything else (a range, a path, an
 * npm spec, a value with spaces or shell metacharacters) must be rejected
 * before a command is built.
 *
 * Returns null when the value is valid, or a human-readable error otherwise.
 */
export function validateCreateViteSelector(value: string): string | null {
  const selector = value.trim();
  if (selector.length === 0) {
    return 'DEVBOILER_CREATE_VITE cannot be empty. Use a plain version (e.g. 9.4.2) or a dist-tag (e.g. latest).';
  }
  if (PLAIN_VERSION_PATTERN.test(selector) || DIST_TAG_PATTERN.test(selector)) {
    return null;
  }
  return `Invalid DEVBOILER_CREATE_VITE value "${selector}". Use a plain version (e.g. 9.4.2) or a dist-tag (e.g. latest, next, beta).`;
}

/**
 * The create-vite selector to use: DEVBOILER_CREATE_VITE when set, otherwise
 * the pinned version. Throws a clear error when the override is neither a
 * plain version nor a dist-tag.
 */
export function resolveCreateViteVersion(
  env: NodeJS.ProcessEnv = process.env
): string {
  const override = env.DEVBOILER_CREATE_VITE?.trim();
  if (!override || override.length === 0) {
    return PINNED_CREATE_VITE_VERSION;
  }
  const error = validateCreateViteSelector(override);
  if (error) {
    throw new Error(error);
  }
  return override;
}


/**
 * Options for the scaffold step
 */
export interface ScaffoldOptions {
  /**
   * Scaffold create-vite's ESLint variant so the generated project ships a
   * flat eslint.config.js that DevBoiler can layer Prettier on top of
   */
  eslint?: boolean;
}

export interface CreateViteCommand {
  cmd: string;
  args: string[];
  /**
   * Set when Yarn 1 is in use: it cannot execute a version-pinned
   * `yarn create <pkg>@<version>` (the shim is named after the spec and fails),
   * so the pinned create-vite runs through npx instead.
   */
  note?: string;
}

/**
 * Detect the Yarn major version (1 for classic, >= 2 for berry).
 * Returns null when yarn is missing or does not report a version.
 *
 * Spawned through cross-spawn (no shell) so the Windows `yarn.cmd` shim is
 * resolved without a shell wrapper.
 */
export function detectYarnMajor(): number | null {
  try {
    const result = spawn.sync('yarn', ['--version'], {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    if (result.error || result.status !== 0 || typeof result.stdout !== 'string') {
      return null;
    }
    const major = Number.parseInt(result.stdout.trim().split('.')[0] ?? '', 10);
    return Number.isFinite(major) ? major : null;
  } catch {
    return null;
  }
}

/**
 * Build the command that scaffolds a project.
 *
 * We call create-vite directly instead of going through npm create/pnpm
 * create/yarn create because those wrappers add prompts that can hang the CLI.
 *
 * - npm: `npx --yes create-vite@<version>`
 * - pnpm: `pnpm dlx create-vite@<version>`
 * - yarn >= 2: `yarn dlx create-vite@<version>`
 * - yarn 1: `npx --yes create-vite@<version>` (Yarn 1's `yarn create` cannot
 *   run a version-pinned starter kit)
 *
 * The --no-interactive flag prevents create-vite from prompting to install
 * dependencies and start the dev server. DevBoiler handles all installation
 * and configuration after scaffolding completes.
 */
export function buildCreateViteCommand(
  packageManager: PackageManager,
  projectName: string,
  scaffoldOptions: ScaffoldOptions = {},
  version: string = resolveCreateViteVersion(),
  yarnMajor: number | null = null
): CreateViteCommand {
  const baseArgs = [
    projectName,
    '--template',
    'react-ts',
    '--no-interactive',
  ];

  // When the ESLint + Prettier feature is requested, ask create-vite for
  // its ESLint variant (newer create-vite releases default to Oxlint for
  // React templates). Older create-vite releases ignore the flag and
  // already scaffold with ESLint.
  if (scaffoldOptions.eslint) {
    baseArgs.push('--eslint');
  }

  switch (packageManager) {
    case 'npm':
      return {
        cmd: 'npx',
        args: ['--yes', `create-vite@${version}`, ...baseArgs],
      };
    case 'pnpm':
      return {
        cmd: 'pnpm',
        args: ['dlx', `create-vite@${version}`, ...baseArgs],
      };
    case 'yarn':
      if (yarnMajor !== null && yarnMajor >= 2) {
        return {
          cmd: 'yarn',
          args: ['dlx', `create-vite@${version}`, ...baseArgs],
        };
      }
      return {
        cmd: 'npx',
        args: ['--yes', `create-vite@${version}`, ...baseArgs],
        note:
          yarnMajor === 1
            ? 'Yarn 1 cannot run a version-pinned create-vite, so scaffolding runs through npx; dependencies are still installed with yarn.'
            : 'The Yarn version could not be detected, so scaffolding runs through npx; dependencies are still installed with yarn.',
      };
  }
}

export class ViteService {
  private readonly packageManager: PackageManager;

  constructor(packageManager: PackageManager = 'npm') {
    this.packageManager = packageManager;
  }

  /**
   * The create-vite command for the current package manager.
   */
  private getCreateCommand(
    projectName: string,
    scaffoldOptions: ScaffoldOptions
  ): CreateViteCommand {
    return buildCreateViteCommand(
      this.packageManager,
      projectName,
      scaffoldOptions,
      resolveCreateViteVersion(),
      this.packageManager === 'yarn' ? detectYarnMajor() : null
    );
  }

  /**
   * Scaffold a new Vite React + TypeScript project
   * Uses stdio: 'inherit' to show create-vite output directly.
   * DevBoiler handles cleanup and feature addition after scaffolding completes.
   */
  async scaffold(
    projectName: string,
    scaffoldOptions: ScaffoldOptions = {}
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const { cmd, args, note } = this.getCreateCommand(
        projectName,
        scaffoldOptions
      );
      if (note) {
        logger.info(note);
      }
      logger.info(`Scaffolding with create-vite@${resolveCreateViteVersion()}`);

      const child = trackChildProcess(
        spawn(cmd, args, {
          stdio: 'inherit',
        })
      );

      child.on('close', (code: number) => {
        if (code === 0) {
          resolve();
        } else {
          reject(new Error(`Vite scaffolding failed with exit code ${code}`));
        }
      });

      child.on('error', (err: Error) => {
        reject(new Error(`Failed to start Vite scaffolding: ${err.message}`));
      });
    });
  }

}
