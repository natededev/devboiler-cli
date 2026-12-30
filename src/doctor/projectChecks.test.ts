import fs from 'fs-extra';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  PROJECT_CHECK_IDS,
  PROJECT_CHECKS,
  runProjectChecks,
} from './projectChecks.js';
import type { ProjectCheckOutcome } from './projectChecks.js';
import { writeAiRulesFiles } from '../features/ai-rules.js';
import { projectVerdict } from './report.js';
import type { DoctorCheckStatus, DoctorFinding } from '../types/index.js';

// ---------------------------- fixtures ----------------------------

const VITE_CONFIG_PLAIN = `import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
});
`;

const VITE_CONFIG_TAILWIND = `import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [tailwindcss(), react()],
});
`;

const VITE_CONFIG_TAILWIND_AND_ALIAS = `import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  plugins: [tailwindcss(), react()],
});
`;

const TSCONFIG_PLAIN = `{
  "compilerOptions": {
    "strict": true
  }
}
`;

const TSCONFIG_ALIASED = `{
  "compilerOptions": {
    "strict": true,
    "paths": { "@/*": ["./src/*"] }
  }
}
`;

const MAIN_TSX = `import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.tsx';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
`;

const APP_TSX = `function App() {
  return <main>Hello</main>;
}

export default App;
`;

const TAILWIND_DEV_DEPENDENCIES = {
  vite: '^8.0.0',
  '@vitejs/plugin-react': '^5.0.0',
  typescript: '~5.9.0',
  tailwindcss: '^4.1.0',
  '@tailwindcss/vite': '^4.1.0',
};

function packageJsonFixture(
  overrides: Record<string, unknown> = {}
): string {
  return `${JSON.stringify(
    {
      name: 'doctor-fixture',
      private: true,
      version: '0.0.0',
      scripts: {
        dev: 'vite',
        build: 'tsc -b && vite build',
        lint: 'oxlint',
      },
      dependencies: {
        react: '^19.1.0',
        'react-dom': '^19.1.0',
      },
      devDependencies: {
        vite: '^8.0.0',
        '@vitejs/plugin-react': '^5.0.0',
        typescript: '~5.9.0',
      },
      ...overrides,
    },
    null,
    2
  )}\n`;
}

// ---------------------------- helpers ----------------------------

let tempDir = '';

beforeEach(async () => {
  tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'devboiler-doctor-'));
});

afterEach(async () => {
  await removeWithRetry(tempDir);
  tempDir = '';
});

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function removeWithRetry(target: string, attempts = 5): Promise<void> {
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      await fs.remove(target);
      return;
    } catch {
      await delay(100);
    }
  }
}

async function writeFixture(
  projectPath: string,
  files: Record<string, string>
): Promise<void> {
  for (const [relativePath, contents] of Object.entries(files)) {
    const absolutePath = path.join(projectPath, relativePath);
    await fs.ensureDir(path.dirname(absolutePath));
    await fs.writeFile(absolutePath, contents);
  }
}

/**
 * A plain Vite + React + TypeScript project: no Tailwind, no AI files, no
 * lockfile, no `@/` alias — the shape a bare `create-vite` run produces.
 */
async function scaffoldPlainProject(
  overrides: Record<string, string> = {}
): Promise<string> {
  const projectPath = path.join(tempDir, 'plain');
  await writeFixture(projectPath, {
    'package.json': packageJsonFixture(),
    'vite.config.ts': VITE_CONFIG_PLAIN,
    'tsconfig.app.json': TSCONFIG_PLAIN,
    'src/main.tsx': MAIN_TSX,
    'src/App.tsx': APP_TSX,
    'src/index.css': 'body {\n  margin: 0;\n}\n',
    ...overrides,
  });
  return projectPath;
}

/**
 * What `devboiler create --add-tailwind` plus `add ai-rules` produces: Tailwind
 * wired through the Vite plugin, `@/` in both configs, one lockfile and the
 * generated AI rules.
 */
async function scaffoldFullProject(): Promise<string> {
  const projectPath = path.join(tempDir, 'full');
  await writeFixture(projectPath, {
    'package.json': packageJsonFixture({
      devDependencies: TAILWIND_DEV_DEPENDENCIES,
    }),
    'vite.config.ts': VITE_CONFIG_TAILWIND_AND_ALIAS,
    'tsconfig.app.json': TSCONFIG_ALIASED,
    'src/main.tsx': MAIN_TSX,
    'src/App.tsx': APP_TSX,
    'src/index.css': '@import "tailwindcss";\n',
    'package-lock.json': '{}\n',
  });
  await writeAiRulesFiles(projectPath, ['claude'], 'npm');
  return projectPath;
}

function finding(outcome: ProjectCheckOutcome, id: string): DoctorFinding {
  const match = outcome.findings.find((entry) => entry.id === id);
  if (!match) {
    throw new Error(`No finding with id ${id}`);
  }
  return match;
}

function statusOf(outcome: ProjectCheckOutcome, id: string): DoctorCheckStatus {
  return finding(outcome, id).status;
}

function failingIds(outcome: ProjectCheckOutcome): string[] {
  return outcome.findings
    .filter((entry) => entry.status === 'fail')
    .map((entry) => entry.id);
}

/** Every file in the tree with its content, to prove doctor writes nothing. */
async function snapshotTree(root: string): Promise<Record<string, string>> {
  const snapshot: Record<string, string> = {};
  const walk = async (directory: string): Promise<void> => {
    const entries = await fs.readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      const absolute = path.join(directory, entry.name);
      const relative = path.relative(root, absolute).split(path.sep).join('/');
      if (entry.isDirectory()) {
        snapshot[`${relative}/`] = '';
        await walk(absolute);
      } else {
        snapshot[relative] = await fs.readFile(absolute, 'utf-8');
      }
    }
  };
  await walk(root);
  return snapshot;
}

// ---------------------------- no false positives ----------------------------

describe('runProjectChecks — freshly created projects', () => {
  it('reports no problems for a plain Vite + React project', async () => {
    const projectPath = await scaffoldPlainProject();

    const outcome = await runProjectChecks(projectPath);

    expect(outcome.isViteReactProject).toBe(true);
    expect(failingIds(outcome)).toEqual([]);
    expect(statusOf(outcome, PROJECT_CHECK_IDS.aiRulesOutdated)).toBe(
      'not-applicable'
    );
    expect(statusOf(outcome, PROJECT_CHECK_IDS.aiRulesMarkers)).toBe(
      'not-applicable'
    );
    expect(statusOf(outcome, PROJECT_CHECK_IDS.lockfiles)).toBe('pass');
    expect(statusOf(outcome, PROJECT_CHECK_IDS.tailwind)).toBe('not-applicable');
    expect(statusOf(outcome, PROJECT_CHECK_IDS.alias)).toBe('pass');
  });

  it('reports no problems when every feature is set up correctly', async () => {
    const projectPath = await scaffoldFullProject();

    const outcome = await runProjectChecks(projectPath);

    expect(failingIds(outcome)).toEqual([]);
    for (const check of PROJECT_CHECKS) {
      expect(statusOf(outcome, check.id)).toBe('pass');
    }
    expect(outcome.packageManager).toBe('npm');
  });

  it('returns the five checks in a stable order with stable ids', async () => {
    const projectPath = await scaffoldPlainProject();

    const outcome = await runProjectChecks(projectPath);

    expect(outcome.findings.map((entry) => entry.id)).toEqual([
      'project.ai-rules-outdated',
      'project.ai-rules-markers',
      'project.lockfiles',
      'project.tailwind',
      'project.alias',
    ]);
  });

  it('never changes a file', async () => {
    const projectPath = await scaffoldFullProject();
    // Break several checks at once so their code paths all run.
    await fs.appendFile(
      path.join(projectPath, 'AGENTS.md'),
      '<!-- devboiler:end -->\n'
    );
    await fs.writeFile(path.join(projectPath, 'src/index.css'), 'body {}\n');
    await fs.writeFile(path.join(projectPath, 'yarn.lock'), '# yarn\n');

    const before = await snapshotTree(projectPath);
    const outcome = await runProjectChecks(projectPath);
    const after = await snapshotTree(projectPath);

    expect(after).toEqual(before);
    expect(failingIds(outcome).length).toBeGreaterThan(0);
  });
});

// ---------------------------- AI rules ----------------------------

describe('runProjectChecks — AI rules', () => {
  it('flags a managed block that no longer matches the project', async () => {
    const projectPath = await scaffoldFullProject();
    expect(
      statusOf(await runProjectChecks(projectPath), PROJECT_CHECK_IDS.aiRulesOutdated)
    ).toBe('pass');

    // Adding a package changes the facts the block is generated from.
    const packageJsonPath = path.join(projectPath, 'package.json');
    const packageJson = await fs.readJson(packageJsonPath);
    packageJson.dependencies.zustand = '^5.0.0';
    await fs.writeJson(packageJsonPath, packageJson, { spaces: 2 });

    const outcome = await runProjectChecks(projectPath);
    const outdated = finding(outcome, PROJECT_CHECK_IDS.aiRulesOutdated);

    expect(outdated.status).toBe('fail');
    expect(outdated.summary).toContain('AGENTS.md');
    expect(outdated.summary).toContain('out of date');
    expect(outdated.fix).toContain(
      'npx devboiler add ai-rules --tools claude --yes'
    );
    expect(outdated.fix).toContain('<!-- devboiler:begin -->');
    expect(statusOf(outcome, PROJECT_CHECK_IDS.aiRulesMarkers)).toBe('pass');
  });

  it('flags broken devboiler markers and explains why', async () => {
    const projectPath = await scaffoldFullProject();
    await fs.appendFile(
      path.join(projectPath, 'AGENTS.md'),
      '<!-- devboiler:end -->\n'
    );

    const outcome = await runProjectChecks(projectPath);
    const markers = finding(outcome, PROJECT_CHECK_IDS.aiRulesMarkers);

    expect(markers.status).toBe('fail');
    expect(markers.summary).toContain('AGENTS.md');
    expect(markers.details?.join(' ')).toContain(
      'found 1 devboiler:begin and 2 devboiler:end markers'
    );
    expect(markers.fix).toContain('exactly one');
    expect(markers.fix).toContain('npx devboiler add ai-rules');
  });

  it('cannot compare the block when the only file has broken markers', async () => {
    const projectPath = await scaffoldPlainProject({
      'AGENTS.md': '# AGENTS.md\n\n<!-- devboiler:begin -->\nno end marker\n',
    });

    const outcome = await runProjectChecks(projectPath);

    expect(statusOf(outcome, PROJECT_CHECK_IDS.aiRulesMarkers)).toBe('fail');
    expect(statusOf(outcome, PROJECT_CHECK_IDS.aiRulesOutdated)).toBe(
      'could-not-check'
    );
  });

  it('does not flag a hand-written AGENTS.md without markers', async () => {
    const projectPath = await scaffoldPlainProject({
      'AGENTS.md': '# My own notes\n\nNo devboiler markers here.\n',
    });

    const outcome = await runProjectChecks(projectPath);

    expect(failingIds(outcome)).toEqual([]);
    expect(statusOf(outcome, PROJECT_CHECK_IDS.aiRulesOutdated)).toBe(
      'not-applicable'
    );
    expect(statusOf(outcome, PROJECT_CHECK_IDS.aiRulesMarkers)).toBe(
      'not-applicable'
    );
  });

  it('mentions only the tool files that exist in the refresh prompt', async () => {
    const projectPath = path.join(tempDir, 'agents-only');
    await writeFixture(projectPath, {
      'package.json': packageJsonFixture(),
      'vite.config.ts': VITE_CONFIG_PLAIN,
      'tsconfig.app.json': TSCONFIG_PLAIN,
      'src/main.tsx': MAIN_TSX,
      'src/index.css': 'body {}\n',
    });
    await writeAiRulesFiles(projectPath, ['claude'], 'npm');
    await fs.remove(path.join(projectPath, 'CLAUDE.md'));

    const packageJsonPath = path.join(projectPath, 'package.json');
    const packageJson = await fs.readJson(packageJsonPath);
    packageJson.dependencies.zustand = '^5.0.0';
    await fs.writeJson(packageJsonPath, packageJson, { spaces: 2 });

    const outcome = await runProjectChecks(projectPath);
    const outdated = finding(outcome, PROJECT_CHECK_IDS.aiRulesOutdated);

    expect(outdated.status).toBe('fail');
    expect(outdated.summary).toContain('AGENTS.md');
    expect(outdated.summary).not.toContain('CLAUDE.md');
    expect(outdated.fix).toContain('npx devboiler add ai-rules --yes');
  });
});

// ---------------------------- lockfiles ----------------------------

describe('runProjectChecks — lockfiles', () => {
  it('fails when more than one package manager lockfile exists', async () => {
    const projectPath = await scaffoldPlainProject({
      'package-lock.json': '{}\n',
      'yarn.lock': '# yarn\n',
    });

    const outcome = await runProjectChecks(projectPath);
    const lockfiles = finding(outcome, PROJECT_CHECK_IDS.lockfiles);
    const details = lockfiles.details?.join(' ') ?? '';

    expect(lockfiles.status).toBe('fail');
    expect(lockfiles.summary).toContain('package-lock.json');
    expect(lockfiles.summary).toContain('yarn.lock');
    // Neither the row nor the prompt may claim a manager was chosen: the only
    // lockfile-based detection is the JSON field / the AI-rules generator.
    expect(details).toContain('no "packageManager" field');
    expect(details).not.toContain('devboiler currently detects');
    expect(lockfiles.fix).toContain('Ask me which package manager');
    expect(lockfiles.fix).toContain(
      'Do not infer it from the lockfile names'
    );
    expect(lockfiles.fix).toContain('- package-lock.json (npm)');
    expect(lockfiles.fix).toContain('- yarn.lock (yarn)');
    expect(lockfiles.fix).not.toContain('I want to use');
    expect(lockfiles.fix).not.toContain('`npm install`');
    // `project.packageManager` keeps reporting the lockfile detection shared
    // with `add`; the fix prompt is the part that must not assume it.
    expect(outcome.packageManager).toBe('npm');
  });

  it('keeps the lockfile of the manager package.json declares', async () => {
    const projectPath = await scaffoldPlainProject({
      'package.json': packageJsonFixture({ packageManager: 'pnpm@10.4.1' }),
      'package-lock.json': '{}\n',
      'pnpm-lock.yaml': 'lockfileVersion: 9.0\n',
      'yarn.lock': '# yarn\n',
    });

    const outcome = await runProjectChecks(projectPath);
    const lockfiles = finding(outcome, PROJECT_CHECK_IDS.lockfiles);
    const details = lockfiles.details?.join(' ') ?? '';

    expect(lockfiles.status).toBe('fail');
    expect(details).toContain('"packageManager": "pnpm@10.4.1"');
    expect(details).toContain('pnpm is the package manager this project wants');
    expect(lockfiles.fix).toContain('so I want to use pnpm');
    expect(lockfiles.fix).toContain('Keep pnpm-lock.yaml');
    expect(lockfiles.fix).toContain('- package-lock.json');
    expect(lockfiles.fix).toContain('- yarn.lock');
    expect(lockfiles.fix).toContain('`pnpm install`');
    expect(lockfiles.fix).not.toContain('`npm install`');
    expect(lockfiles.fix).not.toContain('Ask me which package manager');
  });

  it('asks which manager to create when the declared one has no lockfile', async () => {
    const projectPath = await scaffoldPlainProject({
      'package.json': packageJsonFixture({ packageManager: 'pnpm@10.4.1' }),
      'package-lock.json': '{}\n',
      'yarn.lock': '# yarn\n',
    });

    const outcome = await runProjectChecks(projectPath);
    const lockfiles = finding(outcome, PROJECT_CHECK_IDS.lockfiles);

    expect(lockfiles.status).toBe('fail');
    expect(lockfiles.fix).toContain('so I want to use pnpm');
    expect(lockfiles.fix).toContain('- package-lock.json');
    expect(lockfiles.fix).toContain('- yarn.lock');
    expect(lockfiles.fix).toContain(
      'pnpm-lock.yaml is created from package.json'
    );
    expect(lockfiles.fix).not.toContain('Keep');
  });

  it('asks the user when packageManager names a manager devboiler does not support', async () => {
    const projectPath = await scaffoldPlainProject({
      'package.json': packageJsonFixture({ packageManager: 'bun@1.1.0' }),
      'package-lock.json': '{}\n',
      'pnpm-lock.yaml': 'lockfileVersion: 9.0\n',
    });

    const outcome = await runProjectChecks(projectPath);
    const lockfiles = finding(outcome, PROJECT_CHECK_IDS.lockfiles);

    expect(lockfiles.status).toBe('fail');
    expect(lockfiles.fix).toContain('Ask me which package manager');
    expect(lockfiles.fix).not.toContain('bun install');
  });

  it('passes with exactly one lockfile', async () => {
    const projectPath = await scaffoldPlainProject({
      'pnpm-lock.yaml': 'lockfileVersion: 9.0\n',
    });

    const outcome = await runProjectChecks(projectPath);

    expect(statusOf(outcome, PROJECT_CHECK_IDS.lockfiles)).toBe('pass');
    expect(outcome.packageManager).toBe('pnpm');
  });

  it('passes without any lockfile', async () => {
    const projectPath = await scaffoldPlainProject();

    const outcome = await runProjectChecks(projectPath);

    expect(statusOf(outcome, PROJECT_CHECK_IDS.lockfiles)).toBe('pass');
  });
});

// ---------------------------- Tailwind ----------------------------

describe('runProjectChecks — Tailwind', () => {
  it('fails when Tailwind is installed but the plugin and import are missing', async () => {
    const projectPath = await scaffoldPlainProject({
      'package.json': packageJsonFixture({
        devDependencies: TAILWIND_DEV_DEPENDENCIES,
      }),
    });

    const outcome = await runProjectChecks(projectPath);
    const tailwind = finding(outcome, PROJECT_CHECK_IDS.tailwind);

    expect(tailwind.status).toBe('fail');
    expect(tailwind.summary).toContain('vite.config.ts');
    expect(tailwind.summary).toContain('src/index.css');
    expect(tailwind.fix).toContain("@tailwindcss/vite");
    expect(tailwind.fix).toContain('@import "tailwindcss";');
  });

  it('fails when only the CSS import is missing', async () => {
    const projectPath = await scaffoldPlainProject({
      'package.json': packageJsonFixture({
        devDependencies: TAILWIND_DEV_DEPENDENCIES,
      }),
      'vite.config.ts': VITE_CONFIG_TAILWIND,
    });

    const outcome = await runProjectChecks(projectPath);
    const tailwind = finding(outcome, PROJECT_CHECK_IDS.tailwind);

    expect(tailwind.status).toBe('fail');
    expect(tailwind.summary).toContain('src/index.css');
    expect(tailwind.summary).not.toContain('vite.config.ts');
    expect(tailwind.fix).toContain('@import "tailwindcss";');
  });

  it('passes when the plugin and the CSS import are both wired up', async () => {
    const projectPath = await scaffoldPlainProject({
      'package.json': packageJsonFixture({
        devDependencies: TAILWIND_DEV_DEPENDENCIES,
      }),
      'vite.config.ts': VITE_CONFIG_TAILWIND,
      'src/index.css': '@import "tailwindcss";\n',
    });

    const outcome = await runProjectChecks(projectPath);

    expect(statusOf(outcome, PROJECT_CHECK_IDS.tailwind)).toBe('pass');
  });

  it('does not flag a Tailwind v3 PostCSS setup', async () => {
    const projectPath = await scaffoldPlainProject({
      'package.json': packageJsonFixture({
        devDependencies: {
          vite: '^8.0.0',
          '@vitejs/plugin-react': '^5.0.0',
          typescript: '~5.9.0',
          tailwindcss: '^3.4.0',
          postcss: '^8.4.0',
          autoprefixer: '^10.4.0',
        },
      }),
      'postcss.config.js': 'export default { plugins: { tailwindcss: {} } };\n',
      'src/index.css': '@tailwind base;\n',
    });

    const outcome = await runProjectChecks(projectPath);
    const tailwind = finding(outcome, PROJECT_CHECK_IDS.tailwind);

    expect(tailwind.status).toBe('not-applicable');
    expect(tailwind.summary).toContain('PostCSS');
    expect(failingIds(outcome)).toEqual([]);
  });

  it('cannot confirm the CSS import when main.tsx imports no stylesheet', async () => {
    const projectPath = await scaffoldPlainProject({
      'package.json': packageJsonFixture({
        devDependencies: TAILWIND_DEV_DEPENDENCIES,
      }),
      'vite.config.ts': VITE_CONFIG_TAILWIND,
      'src/main.tsx': MAIN_TSX.replace("import './index.css';\n", ''),
    });

    const outcome = await runProjectChecks(projectPath);
    const tailwind = finding(outcome, PROJECT_CHECK_IDS.tailwind);

    expect(tailwind.status).toBe('could-not-check');
    expect(tailwind.summary).toContain('could not be confirmed');
  });
});

// ---------------------------- alias ----------------------------

describe('runProjectChecks — @/ alias', () => {
  it('fails when the alias is only in tsconfig', async () => {
    const projectPath = await scaffoldPlainProject({
      'tsconfig.app.json': TSCONFIG_ALIASED,
    });

    const outcome = await runProjectChecks(projectPath);
    const alias = finding(outcome, PROJECT_CHECK_IDS.alias);

    expect(alias.status).toBe('fail');
    expect(alias.summary).toContain('tsconfig.app.json');
    expect(alias.summary).toContain('vite.config.ts');
    expect(alias.fix).toContain('resolve:');
    expect(alias.fix).toContain("'@'");
  });

  it('fails when the alias is only in the Vite config', async () => {
    const projectPath = await scaffoldPlainProject({
      'vite.config.ts': VITE_CONFIG_TAILWIND_AND_ALIAS,
    });

    const outcome = await runProjectChecks(projectPath);
    const alias = finding(outcome, PROJECT_CHECK_IDS.alias);

    expect(alias.status).toBe('fail');
    expect(alias.summary).toContain('TypeScript');
    expect(alias.fix).toContain('"@/*"');
  });

  it('passes when both sides declare the alias', async () => {
    const projectPath = await scaffoldPlainProject({
      'vite.config.ts': VITE_CONFIG_TAILWIND_AND_ALIAS,
      'tsconfig.app.json': TSCONFIG_ALIASED,
    });

    const outcome = await runProjectChecks(projectPath);

    expect(statusOf(outcome, PROJECT_CHECK_IDS.alias)).toBe('pass');
  });

  it('passes when neither side declares the alias', async () => {
    const projectPath = await scaffoldPlainProject();

    const outcome = await runProjectChecks(projectPath);

    expect(statusOf(outcome, PROJECT_CHECK_IDS.alias)).toBe('pass');
  });

  it('accepts the array form of resolve.alias', async () => {
    const projectPath = await scaffoldPlainProject({
      'tsconfig.app.json': TSCONFIG_ALIASED,
      'vite.config.ts': VITE_CONFIG_PLAIN.replace(
        'plugins: [react()],',
        "resolve: { alias: [{ find: '@', replacement: '/src' }] },\n  plugins: [react()],"
      ),
    });

    const outcome = await runProjectChecks(projectPath);

    expect(statusOf(outcome, PROJECT_CHECK_IDS.alias)).toBe('pass');
  });

  it('does not flag vite-tsconfig-paths projects', async () => {
    const projectPath = await scaffoldPlainProject({
      'package.json': packageJsonFixture({
        devDependencies: {
          vite: '^8.0.0',
          '@vitejs/plugin-react': '^5.0.0',
          typescript: '~5.9.0',
          'vite-tsconfig-paths': '^5.1.0',
        },
      }),
      'tsconfig.app.json': TSCONFIG_ALIASED,
    });

    const outcome = await runProjectChecks(projectPath);
    const alias = finding(outcome, PROJECT_CHECK_IDS.alias);

    expect(alias.status).toBe('pass');
    expect(alias.summary).toContain('vite-tsconfig-paths');
  });

  it('does not flag a project without a tsconfig', async () => {
    const projectPath = path.join(tempDir, 'no-tsconfig');
    await writeFixture(projectPath, {
      'package.json': packageJsonFixture(),
      'vite.config.ts': VITE_CONFIG_TAILWIND_AND_ALIAS,
      'src/main.tsx': MAIN_TSX,
      'src/index.css': 'body {}\n',
    });

    const outcome = await runProjectChecks(projectPath);

    expect(statusOf(outcome, PROJECT_CHECK_IDS.alias)).toBe('not-applicable');
  });
});

// ---------------------------- not a project / unreadable ----------------------------

describe('runProjectChecks — outside a project and unreadable configs', () => {
  it('skips every check when there is no package.json', async () => {
    const projectPath = path.join(tempDir, 'empty');
    await fs.ensureDir(projectPath);

    const outcome = await runProjectChecks(projectPath);

    expect(outcome.isViteReactProject).toBe(false);
    expect(outcome.packageManager).toBeNull();
    expect(outcome.findings).toHaveLength(5);
    expect(outcome.findings.every((entry) => entry.status === 'not-applicable')).toBe(
      true
    );
    expect(outcome.findings[0]?.summary).toContain('not a Vite + React project');
  });

  it('skips every check for a package.json without react and vite', async () => {
    const projectPath = path.join(tempDir, 'not-vite');
    await writeFixture(projectPath, {
      'package.json': `${JSON.stringify(
        {
          name: 'cli-tool',
          dependencies: { commander: '^12.0.0' },
        },
        null,
        2
      )}\n`,
    });

    const outcome = await runProjectChecks(projectPath);

    expect(outcome.isViteReactProject).toBe(false);
    expect(failingIds(outcome)).toEqual([]);
  });

  it('skips every check when package.json is not valid JSON', async () => {
    const projectPath = path.join(tempDir, 'broken-json');
    await writeFixture(projectPath, { 'package.json': '{ not json' });

    const outcome = await runProjectChecks(projectPath);

    expect(outcome.isViteReactProject).toBe(false);
  });

  it('reports "could not check" instead of guessing when a config is unreadable', async () => {
    const projectPath = await scaffoldPlainProject({
      'package.json': packageJsonFixture({
        devDependencies: TAILWIND_DEV_DEPENDENCIES,
      }),
      'tsconfig.app.json': TSCONFIG_ALIASED,
      'AGENTS.md': `# AGENTS.md\n\n<!-- devboiler:begin -->\n## Stack\n<!-- devboiler:end -->\n`,
    });
    // A directory where vite.config.ts should be: pathExists is true but the
    // file cannot be read (EISDIR on every platform).
    await fs.remove(path.join(projectPath, 'vite.config.ts'));
    await fs.ensureDir(path.join(projectPath, 'vite.config.ts'));

    const outcome = await runProjectChecks(projectPath);

    expect(failingIds(outcome)).toEqual([]);
    expect(statusOf(outcome, PROJECT_CHECK_IDS.aiRulesOutdated)).toBe(
      'could-not-check'
    );
    expect(statusOf(outcome, PROJECT_CHECK_IDS.aiRulesMarkers)).toBe(
      'could-not-check'
    );
    expect(statusOf(outcome, PROJECT_CHECK_IDS.tailwind)).toBe(
      'could-not-check'
    );
    expect(statusOf(outcome, PROJECT_CHECK_IDS.alias)).toBe('could-not-check');
    expect(finding(outcome, PROJECT_CHECK_IDS.alias).summary).toContain(
      'could not be read'
    );
  });

  it('never claims the project checks passed when one could not be checked', async () => {
    // The Vite plugin is registered, but nothing confirms the CSS side: that
    // is a `could-not-check`, so the verdict must not say everything passed.
    const projectPath = await scaffoldPlainProject({
      'package.json': packageJsonFixture({
        devDependencies: TAILWIND_DEV_DEPENDENCIES,
      }),
      'vite.config.ts': VITE_CONFIG_TAILWIND,
      'src/main.tsx': MAIN_TSX.replace("import './index.css';\n", ''),
    });

    const outcome = await runProjectChecks(projectPath);
    const verdict = projectVerdict(outcome.findings);

    expect(statusOf(outcome, PROJECT_CHECK_IDS.tailwind)).toBe(
      'could-not-check'
    );
    expect(failingIds(outcome)).toEqual([]);
    expect(verdict.level).toBe('warning');
    expect(verdict.message).toContain('1 of 5 project checks could not be checked');
    expect(verdict.message).not.toContain('passed');
  });
});
