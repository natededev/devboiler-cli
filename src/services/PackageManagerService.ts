import spawn from 'cross-spawn';
import { logger, trackChildProcess } from '../utils/index.js';
import type { PackageManager } from '../types/index.js';

/**
 * Service for managing package manager operations
 * Handles dependency installation across npm, pnpm, and yarn
 *
 * Commands are spawned through cross-spawn, never through a shell: it resolves
 * the Windows `.cmd` shims itself, so project paths containing spaces (or any
 * other shell metacharacters) are passed through untouched and Node's DEP0190
 * warning about `shell: true` with args is avoided.
 */
export class PackageManagerService {
  private readonly packageManager: PackageManager;

  constructor(packageManager: PackageManager = 'npm') {
    this.packageManager = packageManager;
  }

  /**
   * Install dependencies in the specified directory
   */
  async install(cwd: string): Promise<void> {
    return new Promise((resolve, reject) => {
      logger.info(`Installing dependencies with ${this.packageManager}...`);

      const args = ['install'];

      const child = trackChildProcess(
        spawn(this.packageManager, args, {
          cwd,
          stdio: 'inherit',
        })
      );

      child.on('close', (code) => {
        if (code === 0) {
          resolve();
        } else {
          reject(new Error(`${this.packageManager} install failed with code ${code}`));
        }
      });

      child.on('error', (err) => {
        reject(err);
      });
    });
  }

  /**
   * Add packages to the project
   */
  async addPackages(
    packages: string[],
    cwd: string,
    dev: boolean = false
  ): Promise<void> {
    if (packages.length === 0) {
      return;
    }

    return new Promise((resolve, reject) => {
      // Every supported manager flags development dependencies with -D:
      // npm install -D · pnpm add -D · yarn add -D
      const baseArgs =
        this.packageManager === 'npm'
          ? dev
            ? ['install', '-D']
            : ['install']
          : dev
            ? ['add', '-D']
            : ['add'];

      const args = [...baseArgs, ...packages];

      logger.info(
        `Adding ${dev ? 'dev ' : ''}packages: ${packages.join(', ')}`
      );

      const child = trackChildProcess(
        spawn(this.packageManager, args, {
          cwd,
          stdio: 'inherit',
        })
      );

      child.on('close', (code) => {
        if (code === 0) {
          resolve();
        } else {
          reject(
            new Error(
              `${this.packageManager} add failed with code ${code}`
            )
          );
        }
      });

      child.on('error', (err) => {
        reject(err);
      });
    });
  }
}