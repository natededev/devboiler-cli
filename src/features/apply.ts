import fs from 'fs-extra';
import path from 'path';
import { PackageManagerService } from '../services/PackageManagerService.js';
import { recordPackageVersions } from '../services/dependencyRecorder.js';
import { LOCKFILES } from './project.js';
import type { FeaturePlan } from './types.js';
import type { PackageManager } from '../types/index.js';

/**
 * Signature of the install step. Injectable so tests can simulate failures.
 */
export type PackageInstaller = (
  packages: string[],
  projectRoot: string,
  dev: boolean,
  packageManager: PackageManager
) => Promise<void>;

/**
 * Signature of the --skip-install recording step.
 */
export type PackageRecorder = (
  projectRoot: string,
  packages: string[],
  dev: boolean
) => Promise<void>;

export const defaultInstallPackages: PackageInstaller = async (
  packages,
  projectRoot,
  dev,
  packageManager
) => {
  await new PackageManagerService(packageManager).addPackages(
    packages,
    projectRoot,
    dev
  );
};

export const defaultRecordPackages: PackageRecorder = async (
  projectRoot,
  packages,
  dev
) => {
  await recordPackageVersions(projectRoot, packages, dev);
};

/**
 * Remembers the original content of every file a run may touch so a failure
 * (or Ctrl+C) can put the project back exactly as it was. Files that did not
 * exist are remembered as null and deleted on rollback.
 */
export class FileTransaction {
  private readonly backups = new Map<string, string | null>();
  private finished = false;

  constructor(private readonly projectRoot: string) {}

  /**
   * Snapshot a project-relative file. Idempotent — the first snapshot wins.
   */
  async track(relativePath: string): Promise<void> {
    if (this.backups.has(relativePath)) {
      return;
    }
    const absolutePath = path.join(this.projectRoot, relativePath);
    const exists = await fs.pathExists(absolutePath);
    this.backups.set(
      relativePath,
      exists ? await fs.readFile(absolutePath, 'utf-8') : null
    );
  }

  /**
   * Number of files snapshotted so far.
   */
  get trackedCount(): number {
    return this.backups.size;
  }

  /**
   * Restore every tracked file. Safe to call more than once.
   */
  async rollback(): Promise<void> {
    if (this.finished) {
      return;
    }
    this.finished = true;

    for (const [relativePath, content] of this.backups) {
      const absolutePath = path.join(this.projectRoot, relativePath);
      if (content === null) {
        await fs.remove(absolutePath);
        await removeEmptyParents(this.projectRoot, path.dirname(absolutePath));
      } else {
        await fs.ensureDir(path.dirname(absolutePath));
        await fs.writeFile(absolutePath, content);
      }
    }
  }

  /**
   * Mark the transaction as successful; later rollback attempts are no-ops.
   */
  commit(): void {
    this.finished = true;
  }
}

async function removeEmptyParents(
  stopAt: string,
  directory: string
): Promise<void> {
  let current = directory;
  const root = path.resolve(stopAt);
  while (
    path.resolve(current) !== root &&
    path.resolve(current).startsWith(root)
  ) {
    try {
      const entries = await fs.readdir(current);
      if (entries.length > 0) {
        return;
      }
      await fs.rmdir(current);
    } catch {
      return;
    }
    current = path.dirname(current);
  }
}

export interface ApplyPlanOptions {
  projectRoot: string;
  plan: FeaturePlan;
  packageManager: PackageManager;
  skipInstall?: boolean;
  /** When true nothing is written and no package manager runs. */
  dryRun?: boolean;
  /** Supply an existing transaction so interrupt handling can roll back. */
  transaction?: FileTransaction;
  installPackages?: PackageInstaller;
  recordPackages?: PackageRecorder;
}

/**
 * Execute a plan. All writes and installs happen inside a transaction:
 * any failure restores original file contents, deletes files this run
 * created, and re-throws so the command can exit with a clear message.
 */
export async function applyPlan(options: ApplyPlanOptions): Promise<void> {
  const {
    projectRoot,
    plan,
    packageManager,
    skipInstall = false,
    dryRun = false,
    installPackages = defaultInstallPackages,
    recordPackages = defaultRecordPackages,
  } = options;

  if (dryRun) {
    return;
  }

  const transaction = options.transaction ?? new FileTransaction(projectRoot);

  // Snapshot everything before the first write. package.json and lockfiles are
  // included because installs and --skip-install recording rewrite them.
  for (const file of plan.creates) {
    await transaction.track(file.path);
  }
  for (const file of plan.modifies) {
    await transaction.track(file.path);
  }
  await transaction.track('package.json');
  for (const lockfile of LOCKFILES) {
    await transaction.track(lockfile);
  }

  try {
    for (const file of plan.creates) {
      const absolutePath = path.join(projectRoot, file.path);
      if (await fs.pathExists(absolutePath)) {
        throw new Error(`Refusing to overwrite existing file "${file.path}"`);
      }
      await fs.ensureDir(path.dirname(absolutePath));
      await fs.writeFile(absolutePath, file.content);
    }

    for (const file of plan.modifies) {
      const absolutePath = path.join(projectRoot, file.path);
      if (!(await fs.pathExists(absolutePath))) {
        throw new Error(`Cannot modify missing file "${file.path}"`);
      }
      const current = await fs.readFile(absolutePath, 'utf-8');
      if (current !== file.before) {
        throw new Error(
          `Refusing to modify "${file.path}": it changed after the plan was made`
        );
      }
      await fs.writeFile(absolutePath, file.after);
    }

    const runtimePackages = plan.packages
      .filter((pkg) => !pkg.dev)
      .map((pkg) => pkg.name);
    const devPackages = plan.packages
      .filter((pkg) => pkg.dev)
      .map((pkg) => pkg.name);

    if (skipInstall) {
      if (runtimePackages.length > 0) {
        await recordPackages(projectRoot, runtimePackages, false);
      }
      if (devPackages.length > 0) {
        await recordPackages(projectRoot, devPackages, true);
      }
    } else {
      if (runtimePackages.length > 0) {
        await installPackages(
          runtimePackages,
          projectRoot,
          false,
          packageManager
        );
      }
      if (devPackages.length > 0) {
        await installPackages(devPackages, projectRoot, true, packageManager);
      }
    }
  } catch (error) {
    await transaction.rollback();
    throw error;
  }

  transaction.commit();
}
