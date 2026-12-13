import { spawn } from 'node:child_process';
import { trackChildProcess } from '../utils/index.js';
import type { PackageManager } from '../types/index.js';

/**
 * Service for scaffolding Vite projects
 * Spawns the official Vite create command with the react-ts template
 *
 * Uses --no-interactive flag to prevent create-vite from:
 * - Prompting to install dependencies
 * - Auto-starting the dev server
 *
 * DevBoiler handles all installation and configuration after scaffolding completes.
 */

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

export class ViteService {
  private readonly packageManager: PackageManager;

  constructor(packageManager: PackageManager = 'npm') {
    this.packageManager = packageManager;
  }

  /**
   * Get the create vite command for the current package manager
   * We call create-vite directly instead of going through npm create/pnpm create/yarn create
   * because the npm create wrapper has prompts that can hang the CLI.
   *
   * The --no-interactive flag prevents create-vite from prompting to install
   * dependencies and start the dev server. DevBoiler handles all installation
   * and configuration after scaffolding completes.
   */
  private getCreateCommand(
    projectName: string,
    scaffoldOptions: ScaffoldOptions
  ): { cmd: string; args: string[] } {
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

    switch (this.packageManager) {
      case 'npm':
        return {
          cmd: 'npx',
          args: ['--yes', 'create-vite@latest', ...baseArgs],
        };
      case 'pnpm':
        return {
          cmd: 'pnpm',
          args: ['dlx', 'create-vite@latest', ...baseArgs],
        };
      case 'yarn':
        return {
          cmd: 'yarn',
          args: ['create', 'vite@latest', ...baseArgs],
        };
    }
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
      const { cmd, args } = this.getCreateCommand(
        projectName,
        scaffoldOptions
      );

      const child = trackChildProcess(
        spawn(cmd, args, {
          stdio: 'inherit',
          shell: process.platform === 'win32',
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
