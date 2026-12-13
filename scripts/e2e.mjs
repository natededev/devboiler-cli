#!/usr/bin/env node
/**
 * End-to-end smoke test for the devboiler CLI (`npm run test:e2e`).
 *
 * Proves the shipped package works end to end:
 *   1. builds the CLI from the current sources (tsc)
 *   2. packs the package into a tarball (npm pack --json)
 *   3. installs the tarball into a throwaway prefix in the OS temp dir
 *   4. scaffolds a project headlessly with every feature enabled:
 *      devboiler create e2e-app --yes --add-tailwind --add-zustand
 *        --add-react-router --add-eslint-prettier
 *   5. verifies the generated app's files and package.json sections
 *   6. runs `npm run build` and `npm run lint` inside the generated app
 *
 * Any non-zero exit code fails the run. Needs network access (npm registry).
 * Kept separate from `npm test` because it is slow and hits the network.
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const PROJECT_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..'
);
const USE_SHELL = process.platform === 'win32';
const APP_NAME = 'e2e-app';
const CREATE_ARGS = [
  'create',
  APP_NAME,
  '--yes',
  '--add-tailwind',
  '--add-zustand',
  '--add-react-router',
  '--add-eslint-prettier',
];

/** Run a command to completion, inheriting stdio. Throws on non-zero exit. */
function run(command, args, cwd) {
  const label = [command, ...args].join(' ');
  console.log(`\n[e2e] $ ${label}  (in ${cwd})`);
  const result = spawnSync(command, args, {
    cwd,
    stdio: 'inherit',
    shell: USE_SHELL,
  });
  if (result.error) {
    throw new Error(`Failed to start "${label}": ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(
      `Command failed with exit code ${result.status ?? 'signal'}: ${label}`
    );
  }
}

/** Run a command and return stdout. Throws on non-zero exit. */
function capture(command, args, cwd) {
  const label = [command, ...args].join(' ');
  const result = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    shell: USE_SHELL,
  });
  if (result.error) {
    throw new Error(`Failed to start "${label}": ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(
      `Command failed with exit code ${result.status ?? 'signal'}: ${label}\n${result.stderr ?? ''}`
    );
  }
  return result.stdout ?? '';
}

/** Pack the current package and return the tarball file name. */
function packPackage() {
  console.log('[e2e] packing the package (npm pack --json)');
  const output = capture('npm', ['pack', '--json'], PROJECT_ROOT);
  let packed;
  try {
    const jsonStart = output.indexOf('[');
    packed = JSON.parse(jsonStart === -1 ? output : output.slice(jsonStart));
  } catch {
    throw new Error(`Could not parse "npm pack --json" output:\n${output}`);
  }
  const tarballName = Array.isArray(packed) ? packed[0]?.filename : undefined;
  if (!tarballName) {
    throw new Error(
      `"npm pack --json" reported no tarball filename:\n${output}`
    );
  }
  return tarballName;
}

/** Sanity-check the generated project before compiling it. */
function verifyGeneratedApp(generatedDir) {
  const expectedFiles = [
    'index.html',
    'package.json',
    'public/favicon.svg',
    'src/App.tsx',
    'src/index.css',
    'src/store/counterStore.ts',
    'eslint.config.js',
    'eslint.config.base.js',
    '.prettierrc',
  ];
  for (const relativePath of expectedFiles) {
    if (!fs.existsSync(path.join(generatedDir, relativePath))) {
      throw new Error(`Generated app is missing "${relativePath}"`);
    }
  }

  const packageJson = JSON.parse(
    fs.readFileSync(path.join(generatedDir, 'package.json'), 'utf8')
  );
  for (const dependency of ['zustand', 'react-router-dom']) {
    if (!(dependency in (packageJson.dependencies ?? {}))) {
      throw new Error(
        `Generated app is missing runtime dependency "${dependency}"`
      );
    }
  }
  for (const dependency of [
    'tailwindcss',
    '@tailwindcss/vite',
    'prettier',
    'eslint-config-prettier',
  ]) {
    if (!(dependency in (packageJson.devDependencies ?? {}))) {
      throw new Error(
        `Generated app is missing dev dependency "${dependency}"`
      );
    }
  }
  if (packageJson.scripts?.format !== 'prettier --write .') {
    throw new Error('Generated app is missing the "format" script');
  }

  const indexHtml = fs.readFileSync(
    path.join(generatedDir, 'index.html'),
    'utf8'
  );
  if (!indexHtml.includes('<title>DevBoiler | e2e-app</title>')) {
    throw new Error(
      'Generated index.html was not rebranded with the DevBoiler title'
    );
  }
  console.log('[e2e] generated app content checks passed');
}

function main() {
  console.log('[e2e] DevBoiler end-to-end smoke test');
  let tempRoot = '';
  try {
    // 1. Build the CLI from the current sources
    run('npm', ['run', 'build'], PROJECT_ROOT);

    // 2. Pack the package (files allowlist: dist, bin, assets, docs)
    const tarballName = packPackage();

    // 3. Prepare a throwaway install + workspace area in the OS temp dir
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'devboiler-e2e-'));
    const installDir = path.join(tempRoot, 'install');
    const workspaceDir = path.join(tempRoot, 'workspace');
    fs.mkdirSync(installDir, { recursive: true });
    fs.mkdirSync(workspaceDir, { recursive: true });

    // Keep the repo clean: stage the tarball into the temp install dir
    fs.copyFileSync(
      path.join(PROJECT_ROOT, tarballName),
      path.join(installDir, tarballName)
    );
    fs.rmSync(path.join(PROJECT_ROOT, tarballName), { force: true });

    // 4. Install the tarball like a real user would
    run('npm', ['init', '-y'], installDir);
    run('npm', ['install', `./${tarballName}`, '--no-audit', '--no-fund'], installDir);

    // 5. Scaffold with every feature enabled using the installed CLI
    const cliBin = path.join(
      '..',
      'install',
      'node_modules',
      'devboiler',
      'bin',
      'devboiler.js'
    );
    run('node', [cliBin, ...CREATE_ARGS], workspaceDir);

    // 6. The generated app must be complete, buildable and lintable
    const generatedDir = path.join(workspaceDir, APP_NAME);
    verifyGeneratedApp(generatedDir);
    run('npm', ['run', 'build'], generatedDir);
    run('npm', ['run', 'lint'], generatedDir);

    console.log('\n[e2e] PASS: install + scaffold + build + lint all succeeded.');
  } catch (error) {
    console.error(
      `\n[e2e] FAIL: ${error instanceof Error ? error.message : String(error)}`
    );
    process.exitCode = 1;
  } finally {
    if (tempRoot) {
      fs.rmSync(tempRoot, {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 200,
      });
    }
  }
}

main();
