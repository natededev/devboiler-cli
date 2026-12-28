#!/usr/bin/env node
/**
 * End-to-end smoke test for the devboiler CLI (`npm run test:e2e`).
 *
 * Proves the shipped package works end to end in three scenarios:
 *   1. full scaffold — builds the CLI, packs it, installs the tarball into a
 *      throwaway prefix, scaffolds a project headlessly with every feature
 *      enabled (devboiler create e2e-app --yes --add-*), verifies the files,
 *      then runs `npm run build` and `npm run lint`.
 *   2. add to an existing project — scaffolds `base` with `create base --yes`,
 *      checks that `add tailwind --dry-run` writes nothing, then runs
 *      `add tailwind --yes` and `add zustand --yes`, verifies the files, and
 *      builds + lints the project again.
 *   3. AI-ready project — scaffolds `ai-app` with Tailwind, Zustand, and
 *      `--ai claude,gemini,copilot,cline`, verifies AGENTS.md and the tool
 *      files, then runs `add react-router --yes` and checks that AGENTS.md was
 *      refreshed with the router before building and linting again.
 *
 * Any non-zero exit code fails the run. Needs network access (npm registry).
 * Kept separate from `npm test` because it is slow and hits the network.
 *
 * Every command is spawned through cross-spawn (never `shell: true`), the
 * install and workspace folders deliberately contain spaces, and each
 * DevBoiler invocation is asserted to print no DEP0190 deprecation warning.
 */

import spawn from 'cross-spawn';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const PROJECT_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..'
);
/**
 * Node's DEP0190 deprecation warning ("Passing args to a child process with
 * shell option true ..."). DevBoiler must never trigger it: every command is
 * spawned through cross-spawn without a shell.
 */
const DEP0190_PATTERN =
  /\[DEP0190\]|Passing args to a child process with shell option true/;
const APP_NAME = 'e2e-app';
const ADD_APP_NAME = 'base';
const AI_APP_NAME = 'ai-app';
const CREATE_ARGS = [
  'create',
  APP_NAME,
  '--yes',
  '--add-tailwind',
  '--add-zustand',
  '--add-react-router',
  '--add-eslint-prettier',
];
const AI_CREATE_ARGS = [
  'create',
  AI_APP_NAME,
  '--yes',
  '--add-tailwind',
  '--add-zustand',
  '--ai',
  'claude,gemini,copilot,cline',
];

/** Format a command line for logs. */
function formatCommand(command, args) {
  return [command, ...args].join(' ');
}

/**
 * Run a command to completion, streaming its output to this process while
 * collecting it. Returns the combined stdout+stderr. Throws on non-zero exit.
 *
 * cross-spawn is used instead of `shell: true` so arguments keep their
 * quoting on Windows (paths and project folders containing spaces) and Node
 * never emits the DEP0190 warning.
 */
async function run(command, args, cwd) {
  const label = formatCommand(command, args);
  console.log(`\n[e2e] $ ${label}  (in ${cwd})`);

  return await new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let output = '';
    child.stdout?.on('data', (chunk) => {
      output += chunk;
      process.stdout.write(chunk);
    });
    child.stderr?.on('data', (chunk) => {
      output += chunk;
      process.stderr.write(chunk);
    });

    child.on('error', (error) => {
      reject(new Error(`Failed to start "${label}": ${error.message}`));
    });
    child.on('close', (code, signal) => {
      if (code === 0) {
        resolve(output);
      } else {
        reject(
          new Error(`Command failed with exit code ${code ?? signal}: ${label}`)
        );
      }
    });
  });
}

/**
 * Run a DevBoiler command and fail the run when its output contains Node's
 * DEP0190 deprecation warning. This is the regression guard for spawning
 * package managers and create-vite with a shell.
 */
async function runDevboiler(cliBin, cliArgs, cwd, scenario) {
  const output = await run('node', [cliBin, ...cliArgs], cwd);
  if (DEP0190_PATTERN.test(output)) {
    throw new Error(
      `${scenario}: devboiler printed a DEP0190 deprecation warning (a child process was spawned with shell: true)`
    );
  }
  return output;
}

/** Run a command and return stdout. Throws on non-zero exit. */
function capture(command, args, cwd) {
  const label = formatCommand(command, args);
  const result = spawn.sync(command, args, {
    cwd,
    encoding: 'utf8',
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

/** Verify the "add to an existing project" scenario. */
function verifyAddScenario(projectDir) {
  const packageJsonPath = path.join(projectDir, 'package.json');
  const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));

  if (!('zustand' in (packageJson.dependencies ?? {}))) {
    throw new Error('add scenario is missing runtime dependency "zustand"');
  }
  for (const dependency of ['tailwindcss', '@tailwindcss/vite']) {
    if (!(dependency in (packageJson.devDependencies ?? {}))) {
      throw new Error(
        `add scenario is missing dev dependency "${dependency}"`
      );
    }
  }

  const viteConfig = fs.readFileSync(
    path.join(projectDir, 'vite.config.ts'),
    'utf8'
  );
  if (!viteConfig.includes('@tailwindcss/vite')) {
    throw new Error('add scenario did not register the Tailwind Vite plugin');
  }
  if (!viteConfig.includes('tailwindcss()')) {
    throw new Error('add scenario did not call tailwindcss() in plugins');
  }

  const indexCss = fs.readFileSync(
    path.join(projectDir, 'src', 'index.css'),
    'utf8'
  );
  if (!indexCss.includes('@import "tailwindcss";')) {
    throw new Error('add scenario did not add the Tailwind CSS import');
  }

  if (!fs.existsSync(path.join(projectDir, 'src/store/counterStore.ts'))) {
    throw new Error('add scenario is missing src/store/counterStore.ts');
  }

  console.log('[e2e] add scenario content checks passed');
}

/** Prove `add tailwind --dry-run` leaves the project byte-identical. */
async function verifyDryRunWritesNothing(cliBin, projectDir) {
  const tracked = ['package.json', 'vite.config.ts', 'src/index.css'];
  const before = new Map(
    tracked.map((relativePath) => [
      relativePath,
      fs.readFileSync(path.join(projectDir, relativePath)),
    ])
  );

  await runDevboiler(
    cliBin,
    ['add', 'tailwind', '--dry-run'],
    projectDir,
    'add tailwind --dry-run'
  );

  for (const relativePath of tracked) {
    const after = fs.readFileSync(path.join(projectDir, relativePath));
    if (!after.equals(before.get(relativePath))) {
      throw new Error(
        `add --dry-run modified "${relativePath}" — it must write nothing`
      );
    }
  }
  if (fs.existsSync(path.join(projectDir, 'src/store/counterStore.ts'))) {
    throw new Error('add --dry-run created files — it must write nothing');
  }
  console.log('[e2e] add --dry-run wrote nothing');
}

/** Verify the AI-ready project scenario (create ai-app --ai ...). */
function verifyAiScenario(projectDir) {
  const expectedFiles = [
    'AGENTS.md',
    'CLAUDE.md',
    'GEMINI.md',
    '.github/copilot-instructions.md',
    '.clinerules/devboiler.md',
  ];
  for (const relativePath of expectedFiles) {
    if (!fs.existsSync(path.join(projectDir, relativePath))) {
      throw new Error(`AI app is missing "${relativePath}"`);
    }
  }
  if (
    fs.existsSync(path.join(projectDir, 'CURSOR.md')) ||
    fs.existsSync(path.join(projectDir, '.cursorrules'))
  ) {
    throw new Error('Cursor must not get an extra instruction file');
  }

  const agents = fs.readFileSync(path.join(projectDir, 'AGENTS.md'), 'utf8');
  const expectedFacts = [
    '<!-- devboiler:begin -->',
    '<!-- devboiler:end -->',
    '<!-- Describe what this project does -->',
    'Tailwind CSS v4',
    'Zustand',
    'src/store/',
    'npm run build',
    'npm run lint',
    '`npm run lint` — run oxlint',
  ];
  for (const fact of expectedFacts) {
    if (!agents.includes(fact)) {
      throw new Error(`AGENTS.md is missing "${fact}"`);
    }
  }
  if (agents.includes('run ESLint')) {
    throw new Error(
      'AGENTS.md claims the lint script runs ESLint, but this template runs Oxlint'
    );
  }
  if (agents.includes('src/router.tsx')) {
    throw new Error('AGENTS.md mentions the router before react-router was added');
  }

  const managedStart = agents.indexOf('<!-- devboiler:begin -->');
  const overview = agents.indexOf('<!-- Describe what this project does -->');
  if (overview === -1 || overview > managedStart) {
    throw new Error(
      'The Project overview placeholder must live outside the managed block'
    );
  }

  for (const relativePath of ['CLAUDE.md', 'GEMINI.md']) {
    const content = fs.readFileSync(path.join(projectDir, relativePath), 'utf8');
    if (!content.includes('@AGENTS.md')) {
      throw new Error(`"${relativePath}" does not import AGENTS.md`);
    }
  }

  const copilot = fs.readFileSync(
    path.join(projectDir, '.github/copilot-instructions.md'),
    'utf8'
  );
  if (!copilot.includes('AGENTS.md')) {
    throw new Error('Copilot instructions do not point at AGENTS.md');
  }

  console.log('[e2e] AI scenario content checks passed');
}

/** Verify that `add react-router` refreshed AGENTS.md and kept user text. */
function verifyAgentsRefresh(projectDir) {
  const agents = fs.readFileSync(path.join(projectDir, 'AGENTS.md'), 'utf8');
  for (const fact of [
    '<!-- devboiler:begin -->',
    'React Router',
    'src/router.tsx',
    'createBrowserRouter',
    'E2E overview survives the refresh.',
    '`npm run lint` — run oxlint',
  ]) {
    if (!agents.includes(fact)) {
      throw new Error(`Refreshed AGENTS.md is missing "${fact}"`);
    }
  }
  if (agents.includes('<!-- Describe what this project does -->')) {
    throw new Error('Refreshed AGENTS.md overwrote the edited Project overview');
  }
  if (!fs.existsSync(path.join(projectDir, 'src/router.tsx'))) {
    throw new Error('add react-router did not create src/router.tsx');
  }
  console.log('[e2e] AGENTS.md auto-refresh checks passed');
}

/** Prove generated projects keep TypeScript strict mode enabled. */
function verifyStrictMode(projectDir) {
  // The effective config is what tsc actually uses, not just the JSON text.
  const showConfigOutput = capture(
    'npx',
    ['tsc', '-p', 'tsconfig.app.json', '--showConfig'],
    projectDir
  );
  const jsonStart = showConfigOutput.indexOf('{');
  if (jsonStart === -1) {
    throw new Error(
      `Could not read tsconfig.app.json --showConfig output:\n${showConfigOutput}`
    );
  }
  const effectiveConfig = JSON.parse(showConfigOutput.slice(jsonStart));
  if (effectiveConfig.compilerOptions?.strict !== true) {
    throw new Error(
      'Generated project does not enable TypeScript strict mode (strict !== true)'
    );
  }

  // An implicit any must fail the build when strict is really on.
  const probePath = path.join(projectDir, 'src', '__devboiler_strict_probe.ts');
  fs.writeFileSync(
    probePath,
    'export function implicitAny(value) {\n  return value.length;\n}\n'
  );
  let probeStatus = 0;
  try {
    const result = spawn.sync(
      'npx',
      ['tsc', '-p', 'tsconfig.app.json', '--noEmit'],
      { cwd: projectDir, encoding: 'utf8' }
    );
    if (result.error) {
      throw new Error(
        `Could not run the strict-mode probe: ${result.error.message}`
      );
    }
    probeStatus = result.status ?? 0;
  } finally {
    fs.rmSync(probePath, { force: true });
  }
  if (probeStatus === 0) {
    throw new Error(
      'Generated project compiled an implicit any — strict mode is not effective'
    );
  }

  console.log('[e2e] strict mode checks passed');
}

async function main() {
  console.log('[e2e] DevBoiler end-to-end smoke test');
  console.log(
    `[e2e] create-vite selector: ${process.env.DEVBOILER_CREATE_VITE?.trim() || '(pinned default)'}`
  );
  let tempRoot = '';
  try {
    // 1. Build the CLI from the current sources
    await run('npm', ['run', 'build'], PROJECT_ROOT);

    // 2. Pack the package (files allowlist: dist, bin, assets, docs)
    const tarballName = packPackage();

    // 3. Prepare a throwaway install + workspace area in the OS temp dir.
    //    The folder names deliberately contain spaces: create-vite, the
    //    package managers and the generated vite config must all cope with
    //    them (cross-spawn passes arguments without a shell).
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'devboiler e2e-'));
    const installDir = path.join(tempRoot, 'install with spaces');
    const workspaceDir = path.join(tempRoot, 'workspace with spaces');
    fs.mkdirSync(installDir, { recursive: true });
    fs.mkdirSync(workspaceDir, { recursive: true });

    // Keep the repo clean: stage the tarball into the temp install dir
    fs.copyFileSync(
      path.join(PROJECT_ROOT, tarballName),
      path.join(installDir, tarballName)
    );
    fs.rmSync(path.join(PROJECT_ROOT, tarballName), { force: true });

    // 4. Install the tarball like a real user would
    await run('npm', ['init', '-y'], installDir);
    await run(
      'npm',
      ['install', `./${tarballName}`, '--no-audit', '--no-fund'],
      installDir
    );

    // 5. Scenario 1: scaffold with every feature enabled
    const cliBin = path.join(
      installDir,
      'node_modules',
      'devboiler',
      'bin',
      'devboiler.js'
    );
    await runDevboiler(cliBin, CREATE_ARGS, workspaceDir, 'create e2e-app');

    const generatedDir = path.join(workspaceDir, APP_NAME);
    verifyGeneratedApp(generatedDir);
    verifyStrictMode(generatedDir);
    await run('npm', ['run', 'build'], generatedDir);
    await run('npm', ['run', 'lint'], generatedDir);
    console.log('[e2e] scenario 1 (full scaffold) passed');

    // 6. Scenario 2: add features to an existing plain project
    await runDevboiler(
      cliBin,
      ['create', ADD_APP_NAME, '--yes'],
      workspaceDir,
      'create base'
    );
    const addProjectDir = path.join(workspaceDir, ADD_APP_NAME);

    await verifyDryRunWritesNothing(cliBin, addProjectDir);

    await runDevboiler(
      cliBin,
      ['add', 'tailwind', '--yes'],
      addProjectDir,
      'add tailwind'
    );
    await runDevboiler(
      cliBin,
      ['add', 'zustand', '--yes'],
      addProjectDir,
      'add zustand'
    );

    verifyAddScenario(addProjectDir);
    await run('npm', ['run', 'build'], addProjectDir);
    await run('npm', ['run', 'lint'], addProjectDir);
    console.log('[e2e] scenario 2 (add to existing project) passed');

    // 7. Scenario 3: AI-ready project + AGENTS.md auto-refresh
    await runDevboiler(cliBin, AI_CREATE_ARGS, workspaceDir, 'create ai-app');
    const aiProjectDir = path.join(workspaceDir, AI_APP_NAME);
    verifyAiScenario(aiProjectDir);

    // Edit the user-owned overview; the auto-refresh must leave it untouched.
    const agentsPath = path.join(aiProjectDir, 'AGENTS.md');
    const agentsBefore = fs.readFileSync(agentsPath, 'utf8');
    fs.writeFileSync(
      agentsPath,
      agentsBefore.replace(
        '<!-- Describe what this project does -->',
        'E2E overview survives the refresh.'
      )
    );

    await runDevboiler(
      cliBin,
      ['add', 'react-router', '--yes'],
      aiProjectDir,
      'add react-router'
    );
    verifyAgentsRefresh(aiProjectDir);
    await run('npm', ['run', 'build'], aiProjectDir);
    await run('npm', ['run', 'lint'], aiProjectDir);
    console.log('[e2e] scenario 3 (AI-ready project) passed');

    console.log(
      '\n[e2e] PASS: install + scaffold + add + build + lint all succeeded.'
    );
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

await main();
