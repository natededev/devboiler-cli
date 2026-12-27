import fs from 'fs-extra';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  detectPackageManager,
  isViteReactProject,
  loadProjectContext,
} from './project.js';
import { applyPlan, FileTransaction } from './apply.js';
import { tailwindFeature } from './tailwind.js';
import { zustandFeature } from './zustand.js';
import { reactRouterFeature } from './react-router.js';
import { eslintPrettierFeature } from './eslint-prettier.js';
import { runAdd } from './runAdd.js';
import { renderUnifiedDiff } from './diff.js';
import { getCounterStore, getTailwindCss } from '../services/snippets.js';

// ---------------------------- fixtures ----------------------------

const VITE_CONFIG = `import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
});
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

const MAIN_TSX_WITHOUT_CSS = `import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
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

const INDEX_CSS = `body {
  margin: 0;
}
`;

const ESLINT_CONFIG = `import js from '@eslint/js';

export default [js.configs.recommended];
`;

const ESLINT_CONFIG_UNPARSABLE = `module.exports = [
  { rules: {} },
];
`;

function packageJsonFixture(
  extra: Record<string, unknown> = {}
): string {
  return `${JSON.stringify(
    {
      name: 'fixture-app',
      private: true,
      version: '0.0.0',
      scripts: {
        dev: 'vite',
        build: 'tsc -b && vite build',
        lint: 'eslint .',
      },
      dependencies: {
        react: '^18.3.1',
        'react-dom': '^18.3.1',
      },
      devDependencies: {
        vite: '^5.4.0',
        '@vitejs/plugin-react': '^4.3.1',
      },
      ...extra,
    },
    null,
    2
  )}\n`;
}

// ---------------------------- helpers ----------------------------

let tempDir = '';

beforeEach(async () => {
  tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'devboiler-add-test-'));
});

afterEach(async () => {
  await removeWithRetry(tempDir);
  tempDir = '';
  vi.restoreAllMocks();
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

async function scaffoldProject(
  projectPath: string,
  overrides: Record<string, string> = {}
): Promise<void> {
  await writeFixture(projectPath, {
    'package.json': packageJsonFixture(),
    'vite.config.ts': VITE_CONFIG,
    'src/main.tsx': MAIN_TSX,
    'src/App.tsx': APP_TSX,
    'src/index.css': INDEX_CSS,
    'eslint.config.js': ESLINT_CONFIG,
    ...overrides,
  });
}

async function readTree(
  projectPath: string,
  relativePaths: string[]
): Promise<Record<string, string | null>> {
  const snapshot: Record<string, string | null> = {};
  for (const relativePath of relativePaths) {
    const absolutePath = path.join(projectPath, relativePath);
    snapshot[relativePath] = (await fs.pathExists(absolutePath))
      ? await fs.readFile(absolutePath, 'utf-8')
      : null;
  }
  return snapshot;
}

async function contextFor(projectPath: string) {
  return loadProjectContext(projectPath);
}

// ---------------------------- detection ----------------------------

describe('project detection', () => {
  it('detects npm from package-lock.json', async () => {
    const projectPath = path.join(tempDir, 'app');
    await writeFixture(projectPath, {
      'package.json': packageJsonFixture(),
      'package-lock.json': '{}',
    });
    await expect(detectPackageManager(projectPath)).resolves.toBe('npm');
  });

  it('detects pnpm from pnpm-lock.yaml', async () => {
    const projectPath = path.join(tempDir, 'app');
    await writeFixture(projectPath, {
      'package.json': packageJsonFixture(),
      'pnpm-lock.yaml': 'lockfileVersion: 9',
    });
    await expect(detectPackageManager(projectPath)).resolves.toBe('pnpm');
  });

  it('detects yarn from yarn.lock', async () => {
    const projectPath = path.join(tempDir, 'app');
    await writeFixture(projectPath, {
      'package.json': packageJsonFixture(),
      'yarn.lock': '# yarn lockfile',
    });
    await expect(detectPackageManager(projectPath)).resolves.toBe('yarn');
  });

  it('falls back to npm when no lockfile exists', async () => {
    const projectPath = path.join(tempDir, 'app');
    await writeFixture(projectPath, { 'package.json': packageJsonFixture() });
    await expect(detectPackageManager(projectPath)).resolves.toBe('npm');
  });

  it('prefers package-lock.json when several lockfiles exist', async () => {
    const projectPath = path.join(tempDir, 'app');
    await writeFixture(projectPath, {
      'package.json': packageJsonFixture(),
      'package-lock.json': '{}',
      'yarn.lock': '# yarn lockfile',
    });
    await expect(detectPackageManager(projectPath)).resolves.toBe('npm');
  });

  it('rejects a project that is not React + Vite', async () => {
    const projectPath = path.join(tempDir, 'app');
    await writeFixture(projectPath, {
      'package.json': JSON.stringify(
        { name: 'plain', dependencies: { lodash: '^4.0.0' } },
        null,
        2
      ),
    });

    const project = await contextFor(projectPath);
    expect(isViteReactProject(project.packageJson)).toBe(false);
  });

  it('accepts a Vite + React project even when vite is a devDependency', async () => {
    const projectPath = path.join(tempDir, 'app');
    await scaffoldProject(projectPath);
    const project = await contextFor(projectPath);
    expect(isViteReactProject(project.packageJson)).toBe(true);
  });

  it('honors an explicit package manager override', async () => {
    const projectPath = path.join(tempDir, 'app');
    await scaffoldProject(projectPath);
    const project = await loadProjectContext(projectPath, {
      packageManager: 'pnpm',
    });
    expect(project.packageManager).toBe('pnpm');
  });
});

// ---------------------------- tailwind ----------------------------

describe('tailwind feature', () => {
  it('plans dev packages, the Vite plugin, and the CSS import without writing anything', async () => {
    const projectPath = path.join(tempDir, 'app');
    await scaffoldProject(projectPath);
    const before = await readTree(projectPath, [
      'package.json',
      'vite.config.ts',
      'src/index.css',
    ]);

    const plan = await tailwindFeature.plan(await contextFor(projectPath));

    expect(plan.packages).toEqual([
      { name: 'tailwindcss', dev: true },
      { name: '@tailwindcss/vite', dev: true },
    ]);
    const viteModify = plan.modifies.find(
      (file) => file.path === 'vite.config.ts'
    );
    expect(viteModify?.after).toContain(
      "import tailwindcss from '@tailwindcss/vite';"
    );
    expect(viteModify?.after).toContain('plugins: [tailwindcss(), react()]');
    const cssModify = plan.modifies.find(
      (file) => file.path === 'src/index.css'
    );
    expect(cssModify?.after).toBe(`${getTailwindCss()}${INDEX_CSS}`);
    expect(plan.creates).toHaveLength(0);

    // plan() is read-only
    const after = await readTree(projectPath, [
      'package.json',
      'vite.config.ts',
      'src/index.css',
    ]);
    expect(after).toEqual(before);
  });

  it('skips the Vite edit and prints manual steps when the config shape is unexpected', async () => {
    const projectPath = path.join(tempDir, 'app');
    await scaffoldProject(projectPath, {
      'vite.config.ts': `import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const plugins = [react()];

export default defineConfig({ plugins });
`,
    });

    const plan = await tailwindFeature.plan(await contextFor(projectPath));
    expect(plan.modifies.some((file) => file.path === 'vite.config.ts')).toBe(
      false
    );
    expect(plan.notes.join('\n')).toContain(
      'Could not update vite.config.ts automatically'
    );
    expect(plan.notes.join('\n')).toContain('@tailwindcss/vite');
  });

  it('creates src/index.css and asks main.tsx to import it when no stylesheet is referenced', async () => {
    const projectPath = path.join(tempDir, 'app');
    await scaffoldProject(projectPath, { 'src/main.tsx': MAIN_TSX_WITHOUT_CSS });
    await fs.remove(path.join(projectPath, 'src', 'index.css'));

    const plan = await tailwindFeature.plan(await contextFor(projectPath));
    expect(plan.creates).toEqual([
      { path: 'src/index.css', content: getTailwindCss() },
    ]);
    expect(plan.notes.join('\n')).toContain("import './index.css'");
  });

  it('detects an installed tailwindcss package as already present', async () => {
    const projectPath = path.join(tempDir, 'app');
    await scaffoldProject(projectPath, {
      'package.json': packageJsonFixture({
        devDependencies: {
          vite: '^5.4.0',
          '@vitejs/plugin-react': '^4.3.1',
          tailwindcss: '^4.0.0',
        },
      }),
    });

    const presence = await tailwindFeature.detect(await contextFor(projectPath));
    expect(presence.present).toBe(true);
    expect(presence.detail).toContain('package.json');
  });
});

// ---------------------------- zustand ----------------------------

describe('zustand feature', () => {
  it('plans the dependency and the example store', async () => {
    const projectPath = path.join(tempDir, 'app');
    await scaffoldProject(projectPath);

    const plan = await zustandFeature.plan(await contextFor(projectPath));
    expect(plan.packages).toEqual([{ name: 'zustand', dev: false }]);
    expect(plan.creates).toEqual([
      { path: 'src/store/counterStore.ts', content: getCounterStore() },
    ]);
    await expect(
      fs.pathExists(path.join(projectPath, 'src', 'store', 'counterStore.ts'))
    ).resolves.toBe(false);
  });

  it('does not plan an existing store file again', async () => {
    const projectPath = path.join(tempDir, 'app');
    await scaffoldProject(projectPath, {
      'src/store/counterStore.ts': '// custom store\n',
    });

    const plan = await zustandFeature.plan(await contextFor(projectPath));
    expect(plan.creates).toHaveLength(0);
  });

  it('reports zustand as present when the package is already installed', async () => {
    const projectPath = path.join(tempDir, 'app');
    await scaffoldProject(projectPath, {
      'package.json': packageJsonFixture({
        dependencies: {
          react: '^18.3.1',
          'react-dom': '^18.3.1',
          zustand: '^5.0.0',
        },
      }),
    });

    const presence = await zustandFeature.detect(await contextFor(projectPath));
    expect(presence.present).toBe(true);
    expect(presence.detail).toContain('zustand');
  });
});

// ---------------------------- react-router ----------------------------

describe('react-router feature', () => {
  it('plans react-router-dom and a standalone router file', async () => {
    const projectPath = path.join(tempDir, 'app');
    await scaffoldProject(projectPath);
    const appBefore = await fs.readFile(
      path.join(projectPath, 'src', 'App.tsx'),
      'utf-8'
    );
    const mainBefore = await fs.readFile(
      path.join(projectPath, 'src', 'main.tsx'),
      'utf-8'
    );

    const plan = await reactRouterFeature.plan(await contextFor(projectPath));
    expect(plan.packages).toEqual([{ name: 'react-router-dom', dev: false }]);
    const router = plan.creates.find((file) => file.path === 'src/router.tsx');
    expect(router?.content).toContain('createBrowserRouter');
    expect(router?.content).toContain('export const router');
    // No local component definitions: they trigger react-refresh's
    // only-export-components rule alongside the non-component `router` export.
    expect(router?.content).not.toMatch(/function [A-Z]/);
    expect(router?.content).toContain("element: <h1>Home</h1>");

    // App.tsx and main.tsx are untouched by both plan and preview notes
    expect(plan.modifies).toHaveLength(0);
    expect(
      await fs.readFile(path.join(projectPath, 'src', 'App.tsx'), 'utf-8')
    ).toBe(appBefore);
    expect(
      await fs.readFile(path.join(projectPath, 'src', 'main.tsx'), 'utf-8')
    ).toBe(mainBefore);

    const notes = plan.notes.join('\n');
    expect(notes).toContain("import { RouterProvider } from 'react-router-dom';");
    expect(notes).toContain("import { router } from './router';");
  });

  it('reports react-router-dom as present when already installed', async () => {
    const projectPath = path.join(tempDir, 'app');
    await scaffoldProject(projectPath, {
      'package.json': packageJsonFixture({
        dependencies: {
          react: '^18.3.1',
          'react-dom': '^18.3.1',
          'react-router-dom': '^7.0.0',
        },
      }),
    });

    const presence = await reactRouterFeature.detect(
      await contextFor(projectPath)
    );
    expect(presence.present).toBe(true);
  });
});

// ---------------------------- eslint + prettier ----------------------------

describe('eslint-prettier feature', () => {
  it('plans dev packages, .prettierrc, the format script, and the ESLint wrapper', async () => {
    const projectPath = path.join(tempDir, 'app');
    await scaffoldProject(projectPath);

    const plan = await eslintPrettierFeature.plan(
      await contextFor(projectPath)
    );

    expect(plan.packages).toEqual([
      { name: 'prettier', dev: true },
      { name: 'eslint-config-prettier', dev: true },
    ]);

    expect(
      plan.creates.find((file) => file.path === '.prettierrc')
    ).toBeDefined();
    const base = plan.creates.find(
      (file) => file.path === 'eslint.config.base.js'
    );
    expect(base?.content).toBe(ESLINT_CONFIG);

    const packageJsonModify = plan.modifies.find(
      (file) => file.path === 'package.json'
    );
    expect(packageJsonModify?.after).toContain('"format": "prettier --write ."');

    const eslintModify = plan.modifies.find(
      (file) => file.path === 'eslint.config.js'
    );
    expect(eslintModify?.after).toContain(
      "import baseConfig from './eslint.config.base.js'"
    );
    expect(eslintModify?.after).toContain('eslint-config-prettier');

    // The config on disk is untouched until apply
    await expect(
      fs.readFile(path.join(projectPath, 'eslint.config.js'), 'utf-8')
    ).resolves.toBe(ESLINT_CONFIG);
  });

  it('leaves a config without "export default" untouched and explains why', async () => {
    const projectPath = path.join(tempDir, 'app');
    await scaffoldProject(projectPath, {
      'eslint.config.js': ESLINT_CONFIG_UNPARSABLE,
    });

    const plan = await eslintPrettierFeature.plan(
      await contextFor(projectPath)
    );

    expect(plan.modifies.some((file) => file.path === 'eslint.config.js')).toBe(
      false
    );
    expect(
      plan.creates.some((file) => file.path === 'eslint.config.base.js')
    ).toBe(false);
    expect(plan.notes.join('\n')).toContain('Could not parse eslint.config.js');
  });

  it('only prints instructions when no ESLint flat config exists', async () => {
    const projectPath = path.join(tempDir, 'app');
    await scaffoldProject(projectPath);
    await fs.remove(path.join(projectPath, 'eslint.config.js'));

    const plan = await eslintPrettierFeature.plan(
      await contextFor(projectPath)
    );

    expect(plan.notes.join('\n')).toContain(
      'No eslint.config.js/mjs/ts found'
    );
    expect(
      plan.creates.some((file) => file.path.startsWith('eslint.config'))
    ).toBe(false);
  });

  it('reports the feature as present when both packages are installed', async () => {
    const projectPath = path.join(tempDir, 'app');
    await scaffoldProject(projectPath, {
      'package.json': packageJsonFixture({
        devDependencies: {
          vite: '^5.4.0',
          '@vitejs/plugin-react': '^4.3.1',
          prettier: '^3.3.3',
          'eslint-config-prettier': '^9.1.0',
        },
      }),
    });

    const presence = await eslintPrettierFeature.detect(
      await contextFor(projectPath)
    );
    expect(presence.present).toBe(true);
  });
});

// ---------------------------- apply / rollback ----------------------------

describe('applyPlan', () => {
  it('--dry-run writes nothing and neither installs nor records packages', async () => {
    const projectPath = path.join(tempDir, 'app');
    await scaffoldProject(projectPath);
    const project = await contextFor(projectPath);
    const plan = await zustandFeature.plan(project);
    const before = await readTree(projectPath, [
      'package.json',
      'src/index.css',
      'src/store/counterStore.ts',
    ]);

    const installPackages = vi.fn(async () => undefined);
    const recordPackages = vi.fn(async () => undefined);

    await applyPlan({
      projectRoot: projectPath,
      plan,
      packageManager: 'npm',
      dryRun: true,
      installPackages,
      recordPackages,
    });

    expect(installPackages).not.toHaveBeenCalled();
    expect(recordPackages).not.toHaveBeenCalled();
    expect(
      await readTree(projectPath, [
        'package.json',
        'src/index.css',
        'src/store/counterStore.ts',
      ])
    ).toEqual(before);
  });

  it('restores modified files and deletes created files when the install fails', async () => {
    const projectPath = path.join(tempDir, 'app');
    await scaffoldProject(projectPath);
    const project = await contextFor(projectPath);
    const plan = await zustandFeature.plan(project);

    const beforePackageJson = await fs.readFile(
      path.join(projectPath, 'package.json'),
      'utf-8'
    );

    const installPackages = vi.fn(async () => {
      throw new Error('registry unreachable');
    });

    await expect(
      applyPlan({
        projectRoot: projectPath,
        plan,
        packageManager: 'npm',
        installPackages,
      })
    ).rejects.toThrow('registry unreachable');

    // The store file this run created is gone again
    await expect(
      fs.pathExists(path.join(projectPath, 'src', 'store', 'counterStore.ts'))
    ).resolves.toBe(false);
    // package.json is exactly as it was
    await expect(
      fs.readFile(path.join(projectPath, 'package.json'), 'utf-8')
    ).resolves.toBe(beforePackageJson);
  });

  it('restores modified files when a later step throws', async () => {
    const projectPath = path.join(tempDir, 'app');
    await scaffoldProject(projectPath);
    const project = await contextFor(projectPath);
    const plan = await tailwindFeature.plan(project);

    const beforeVite = await fs.readFile(
      path.join(projectPath, 'vite.config.ts'),
      'utf-8'
    );
    const beforeCss = await fs.readFile(
      path.join(projectPath, 'src', 'index.css'),
      'utf-8'
    );

    const installPackages = vi.fn(async () => {
      throw new Error('npm exploded');
    });

    await expect(
      applyPlan({
        projectRoot: projectPath,
        plan,
        packageManager: 'npm',
        installPackages,
      })
    ).rejects.toThrow('npm exploded');

    await expect(
      fs.readFile(path.join(projectPath, 'vite.config.ts'), 'utf-8')
    ).resolves.toBe(beforeVite);
    await expect(
      fs.readFile(path.join(projectPath, 'src', 'index.css'), 'utf-8')
    ).resolves.toBe(beforeCss);
    await expect(
      fs.readFile(path.join(projectPath, 'package.json'), 'utf-8')
    ).resolves.toBe(packageJsonFixture());
  });

  it('records versions instead of installing with --skip-install', async () => {
    const projectPath = path.join(tempDir, 'app');
    await scaffoldProject(projectPath);
    const project = await contextFor(projectPath);
    const plan = await zustandFeature.plan({ ...project, skipInstall: true });

    const installPackages = vi.fn(async () => undefined);
    const recordPackages = vi.fn(async () => undefined);

    await applyPlan({
      projectRoot: projectPath,
      plan,
      packageManager: 'npm',
      skipInstall: true,
      installPackages,
      recordPackages,
    });

    expect(installPackages).not.toHaveBeenCalled();
    expect(recordPackages).toHaveBeenCalledWith(projectPath, ['zustand'], false);
    await expect(
      fs.pathExists(path.join(projectPath, 'src', 'store', 'counterStore.ts'))
    ).resolves.toBe(true);
  });

  it('refuses to overwrite a file created after planning and rolls back', async () => {
    const projectPath = path.join(tempDir, 'app');
    await scaffoldProject(projectPath);
    const project = await contextFor(projectPath);
    const plan = await zustandFeature.plan(project);

    // Someone creates the planned file between plan() and apply()
    const storePath = path.join(projectPath, 'src', 'store', 'counterStore.ts');
    await fs.ensureDir(path.dirname(storePath));
    await fs.writeFile(storePath, '// mine\n');

    await expect(
      applyPlan({
        projectRoot: projectPath,
        plan,
        packageManager: 'npm',
        installPackages: vi.fn(async () => undefined),
      })
    ).rejects.toThrow('Refusing to overwrite existing file');

    // The user's file survives untouched
    await expect(fs.readFile(storePath, 'utf-8')).resolves.toBe('// mine\n');
  });

  it('rolls back through an explicitly supplied transaction (interrupt safety)', async () => {
    const projectPath = path.join(tempDir, 'app');
    await scaffoldProject(projectPath);
    const project = await contextFor(projectPath);
    const plan = await tailwindFeature.plan(project);
    const transaction = new FileTransaction(projectPath);

    await expect(
      applyPlan({
        projectRoot: projectPath,
        plan,
        packageManager: 'npm',
        transaction,
        installPackages: vi.fn(async () => {
          throw new Error('interrupted install');
        }),
      })
    ).rejects.toThrow('interrupted install');

    // Calling rollback again is a harmless no-op
    await expect(transaction.rollback()).resolves.toBeUndefined();
    await expect(
      fs.readFile(path.join(projectPath, 'src', 'index.css'), 'utf-8')
    ).resolves.toBe(INDEX_CSS);
  });
});

// ---------------------------- runAdd ----------------------------

describe('runAdd', () => {
  it('rejects a project that is not React + Vite with exit code 1', async () => {
    const projectPath = path.join(tempDir, 'app');
    await writeFixture(projectPath, {
      'package.json': JSON.stringify(
        { name: 'plain', dependencies: { lodash: '^4.0.0' } },
        null,
        2
      ),
    });

    const lines: string[] = [];
    const result = await runAdd({
      projectRoot: projectPath,
      featureId: 'tailwind',
      yes: true,
      output: (line) => lines.push(line),
    });

    expect(result.status).toBe('invalid-project');
    expect(result.exitCode).toBe(1);
    expect(lines.join('\n')).toContain(
      'Run this inside a Vite + React project'
    );
  });

  it('is a no-op when the feature is already present', async () => {
    const projectPath = path.join(tempDir, 'app');
    await scaffoldProject(projectPath, {
      'package.json': packageJsonFixture({
        dependencies: {
          react: '^18.3.1',
          'react-dom': '^18.3.1',
          zustand: '^5.0.0',
        },
      }),
    });

    const lines: string[] = [];
    const result = await runAdd({
      projectRoot: projectPath,
      featureId: 'zustand',
      yes: true,
      output: (line) => lines.push(line),
    });

    expect(result.status).toBe('already-present');
    expect(result.exitCode).toBe(0);
    expect(lines.join('\n')).toContain('already present');
    await expect(
      fs.pathExists(path.join(projectPath, 'src', 'store', 'counterStore.ts'))
    ).resolves.toBe(false);
  });

  it('previews the plan with --dry-run and writes nothing', async () => {
    const projectPath = path.join(tempDir, 'app');
    await scaffoldProject(projectPath);
    const before = await readTree(projectPath, [
      'package.json',
      'vite.config.ts',
      'src/index.css',
    ]);

    const lines: string[] = [];
    const result = await runAdd({
      projectRoot: projectPath,
      featureId: 'tailwind',
      dryRun: true,
      output: (line) => lines.push(line),
    });

    expect(result.status).toBe('dry-run');
    expect(result.exitCode).toBe(0);
    const output = lines.join('\n');
    expect(output).toContain('Packages to install');
    expect(output).toContain('vite.config.ts');
    expect(output).toContain('Dry run');

    expect(
      await readTree(projectPath, [
        'package.json',
        'vite.config.ts',
        'src/index.css',
      ])
    ).toEqual(before);
  });

  it('lists the available features for an unknown feature id', async () => {
    const projectPath = path.join(tempDir, 'app');
    await scaffoldProject(projectPath);

    const lines: string[] = [];
    const result = await runAdd({
      projectRoot: projectPath,
      featureId: 'does-not-exist',
      output: (line) => lines.push(line),
    });

    expect(result.status).toBe('unknown-feature');
    expect(result.exitCode).toBe(1);
    const output = lines.join('\n');
    expect(output).toContain('Available features:');
    for (const id of ['tailwind', 'zustand', 'react-router', 'eslint-prettier']) {
      expect(output).toContain(id);
    }
  });
});

// ---------------------------- diff ----------------------------

describe('unified diff', () => {
  it('marks removed and added lines', () => {
    const diff = renderUnifiedDiff('file.txt', 'one\ntwo\n', 'one\nthree\n');
    expect(diff).toContain('--- a/file.txt');
    expect(diff).toContain('+++ b/file.txt');
    expect(diff).toContain('-two');
    expect(diff).toContain('+three');
  });

  it('returns nothing when the contents are identical', () => {
    expect(renderUnifiedDiff('file.txt', 'same\n', 'same\n')).toBe('');
  });
});
