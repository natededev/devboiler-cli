#!/usr/bin/env node

import { Command } from 'commander';
import chalk from 'chalk';
import { createCommand, addCommand, doctorCommand } from './commands/index.js';
import { isSupportedNodeVersion, unsupportedNodeMessage } from './utils/index.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

// Get package.json version
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const packageJson = JSON.parse(
  readFileSync(join(__dirname, '..', 'package.json'), 'utf-8')
);

/**
 * Main CLI entry point
 * Sets up Commander with all commands and global options
 */
function main(): void {
  // Fail fast (and clearly) on a Node.js version the stack no longer supports:
  // the pinned create-vite 9.x release needs Node >= 22.18 (via `hashery`),
  // and Node 18/20 are end of life.
  if (!isSupportedNodeVersion(process.versions.node)) {
    console.error(chalk.red(unsupportedNodeMessage(process.versions.node)));
    process.exit(1);
  }

  const program = new Command();

  program
    .name('devboiler')
    .description(
      'A developer scaffolding tool for React + Vite projects with modern tooling preconfigured'
    )
    .version(packageJson.version, '-v, --version', 'output the current version')
    .addHelpText(
      'after',
      `
Example usage:
  ${chalk.cyan('devboiler create my-app')}           Create a new project with prompts
  ${chalk.cyan('devboiler create my-app --yes')}     Create non-interactively (npm, no features)
  ${chalk.cyan('devboiler create my-app -p pnpm')}   Create with pnpm package manager
  ${chalk.cyan('devboiler create my-app --add-tailwind --add-zustand')}  Create with features
  ${chalk.cyan('devboiler create my-app --ai all')}  Create with AI instruction files (AGENTS.md + tool files)
  ${chalk.cyan('devboiler add tailwind')}            Add Tailwind to an existing Vite + React project
  ${chalk.cyan('devboiler add ai-rules --tools all')}  Generate AI instruction files for an existing project
  ${chalk.cyan('devboiler add tailwind --dry-run')}  Preview the changes without writing them

For more information, visit: ${chalk.blue.underline('https://github.com/natededev/devboiler-cli')}
`
    );

  // Register commands
  createCommand(program);
  addCommand(program);
  doctorCommand(program);

  // Parse arguments
  program.parse(process.argv);

  // Show help if no arguments provided
  if (!process.argv.slice(2).length) {
    program.outputHelp();
  }
}

// Run the CLI
main();