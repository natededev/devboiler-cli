import fs from 'fs-extra';
import path from 'path';
import spawn from 'cross-spawn';
import { logger } from '../utils/index.js';

/**
 * Resolve the latest published version of a package via
 * `npm view <pkg> version`. Needed when --skip-install prevents a real
 * install but package.json still has to list accurate versions.
 *
 * Spawned through cross-spawn without a shell, so the package name is passed
 * as an argument instead of being interpolated into a shell command line.
 */
export async function resolveLatestVersion(pkg: string): Promise<string> {
  try {
    const result = spawn.sync('npm', ['view', pkg, 'version'], {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const stdout = typeof result.stdout === 'string' ? result.stdout : '';
    const version = stdout.trim().split(/\r?\n/)[0]?.trim();
    if (result.error || result.status !== 0 || !version) {
      throw new Error(`npm view ${pkg} version returned no output`);
    }
    return `^${version}`;
  } catch {
    throw new Error(
      `Could not resolve the latest version of "${pkg}" from the npm registry (required because --skip-install records package versions). Check your connection or re-run without --skip-install.`
    );
  }
}

/**
 * Record the latest version of each package in package.json instead of
 * installing it. Runtime packages go to `dependencies`, build-time packages
 * to `devDependencies`. Shared by the create and add flows.
 */
export async function recordPackageVersions(
  projectPath: string,
  packages: string[],
  dev: boolean,
  resolve: (pkg: string) => Promise<string> = resolveLatestVersion
): Promise<void> {
  if (packages.length === 0) {
    return;
  }

  const section = dev ? 'devDependencies' : 'dependencies';
  logger.info(
    `Recording latest versions without installing (${section}): ${packages.join(', ')}`
  );

  const packageJsonPath = path.join(projectPath, 'package.json');
  const packageJson: Record<string, unknown> = await fs.readJson(
    packageJsonPath
  );
  const versions: Record<string, string> = {
    ...((packageJson[section] as Record<string, string> | undefined) ?? {}),
  };

  for (const pkg of packages) {
    versions[pkg] = await resolve(pkg);
  }

  packageJson[section] = versions;
  await fs.writeJson(packageJsonPath, packageJson, { spaces: 2 });
}

/**
 * Add a `format` script to a project's package.json. Returns true when the
 * script was added, false when it already existed (or package.json is
 * missing).
 */
export async function addFormatScript(projectPath: string): Promise<boolean> {
  const packageJsonPath = path.join(projectPath, 'package.json');
  if (!(await fs.pathExists(packageJsonPath))) {
    logger.warning('package.json not found; skipping the format script');
    return false;
  }

  const packageJson: Record<string, unknown> = await fs.readJson(
    packageJsonPath
  );
  const scripts = (packageJson.scripts ?? {}) as Record<string, string>;

  if (scripts.format) {
    return false;
  }

  packageJson.scripts = {
    ...scripts,
    format: 'prettier --write .',
  };

  await fs.writeJson(packageJsonPath, packageJson, { spaces: 2 });
  logger.info('Added "format" script to package.json');
  return true;
}
