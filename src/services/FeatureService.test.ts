import fs from 'fs-extra';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FeatureService } from './FeatureService.js';
import { PackageManagerService } from './PackageManagerService.js';

/**
 * Compile-time-private helpers of FeatureService, made reachable for tests.
 * TypeScript privacy disappears at runtime, so tests reach the helpers
 * through this typed view instead of refactoring production code.
 */
interface FeatureServiceInternals {
  addFormatScript(): Promise<void>;
  resolveLatestVersion(pkg: string): Promise<string>;
}

interface GeneratedPackageJson {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  scripts?: Record<string, string>;
}

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..'
);
const bundledLogoPath = path.join(repoRoot, 'assets', 'devboiler.svg');

// ---------------------------- fixtures ----------------------------

const INDEX_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <link rel="icon" type="image/svg+xml" href="/vite.svg" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Vite + React + TS</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
`;

const DEMO_APP_TSX = `import reactLogo from './assets/react.svg';

function App() {
  return <>count is 0</>;
}

export default App;
`;

const VITE_CONFIG = `import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
});
`;

const ESLINT_CONFIG = `export default [
  {
    rules: {},
  },
];
`;

const TSCONFIG_APP = `{
  // This file owns the compiler options for src/ in current create-vite
  // templates. Comments must survive the alias patching below.
  "compilerOptions": {
    "target": "ES2022",
    /* Bundler module resolution, as emitted by create-vite */
    "moduleResolution": "bundler",
    "strict": true,
    "noEmit": true
  },
  "include": ["src"]
}
`;

const TSCONFIG_ROOT = `{
  // Older single-tsconfig template. Comments must survive patching.
  "compilerOptions": {
    "target": "ES2022",
    "strict": true,
    "noEmit": true
  },
  "include": ["src"]
}
`;

// ---------------------------- helpers ----------------------------

let tempDir = '';

beforeEach(async () => {
  tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'devboiler-test-'));
});

afterEach(async () => {
  await removeWithRetry(tempDir);
  tempDir = '';
});

afterEach(() => {
  vi.restoreAllMocks();
});

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Remove a temp dir, retrying briefly: Windows locks fresh files for a moment. */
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

function packageJsonFixture(
  scripts: Record<string, string> = {
    dev: 'vite',
    build: 'tsc -b && vite build',
    lint: 'eslint .',
  }
): string {
  const content = {
    name: 'fixture-app',
    private: true,
    version: '0.0.0',
    scripts,
  };
  return `${JSON.stringify(content, null, 2)}\n`;
}

async function scaffoldBaseProject(projectPath: string): Promise<void> {
  await writeFixture(projectPath, {
    'package.json': packageJsonFixture(),
    'index.html': INDEX_HTML,
    'src/App.tsx': DEMO_APP_TSX,
    'src/index.css': 'body { margin: 0; }',
    'vite.config.ts': VITE_CONFIG,
    'eslint.config.js': ESLINT_CONFIG,
  });
}

async function readPackageJson(
  projectPath: string
): Promise<GeneratedPackageJson> {
  return (await fs.readJson(
    path.join(projectPath, 'package.json')
  )) as GeneratedPackageJson;
}

function createService(
  projectPath: string,
  skipInstall = false
): FeatureService {
  return new FeatureService(projectPath, 'npm', 'fixture-app', skipInstall);
}

function asInternals(service: FeatureService): FeatureServiceInternals {
  return service as unknown as FeatureServiceInternals;
}

/** Replace the npm-registry version lookup with a deterministic mock. */
function stubVersionLookup(
  service: FeatureService,
  version = '^9.9.9'
): ReturnType<typeof vi.fn<() => Promise<string>>> {
  const mock = vi.fn(async () => version);
  asInternals(service).resolveLatestVersion = mock;
  return mock;
}

describe('FeatureService', () => {
  describe('cleanupBaseTemplate', () => {
    it('removes demo files, writes the DevBoiler favicon, and rebrands the title', async () => {
      const projectPath = path.join(tempDir, 'fixture-app');
      await writeFixture(projectPath, {
        'index.html': INDEX_HTML,
        'src/App.css': '.logo { padding: 10px; }',
        'src/index.css': ':root { color-scheme: light dark; }',
        'src/App.tsx': DEMO_APP_TSX,
        'src/assets/react.svg': '<svg></svg>',
        'public/vite.svg': '<svg></svg>',
        'public/icons.svg': '<svg></svg>',
      });

      const service = createService(projectPath);
      await service.cleanupBaseTemplate();

      // Demo files and leftover template assets are removed
      await expect(
        fs.pathExists(path.join(projectPath, 'src', 'App.css'))
      ).resolves.toBe(false);
      await expect(
        fs.pathExists(path.join(projectPath, 'src', 'assets'))
      ).resolves.toBe(false);
      await expect(
        fs.pathExists(path.join(projectPath, 'public', 'vite.svg'))
      ).resolves.toBe(false);
      await expect(
        fs.pathExists(path.join(projectPath, 'public', 'icons.svg'))
      ).resolves.toBe(false);

      // public/favicon.svg is a copy of the bundled DevBoiler logo
      const favicon = await fs.readFile(
        path.join(projectPath, 'public', 'favicon.svg'),
        'utf-8'
      );
      const bundledLogo = await fs.readFile(bundledLogoPath, 'utf-8');
      expect(favicon).toBe(bundledLogo);

      // index.html: old favicon gone, DevBoiler favicon + title in place
      const html = await fs.readFile(
        path.join(projectPath, 'index.html'),
        'utf-8'
      );
      expect(html).toContain('<title>DevBoiler | fixture-app</title>');
      expect(html).toContain('href="/favicon.svg"');
      expect(html).not.toContain('/vite.svg');

      // Default styling is stripped and App.tsx reduced to a minimal component
      await expect(
        fs.readFile(path.join(projectPath, 'src', 'index.css'), 'utf-8')
      ).resolves.toBe('');
      const appTsx = await fs.readFile(
        path.join(projectPath, 'src', 'App.tsx'),
        'utf-8'
      );
      expect(appTsx).toContain('function App()');
      expect(appTsx).not.toContain('reactLogo');
    });

    it('succeeds when the template ships none of the legacy leftovers', async () => {
      const projectPath = path.join(tempDir, 'fixture-app');
      await writeFixture(projectPath, {
        'index.html': INDEX_HTML,
        'src/App.tsx': DEMO_APP_TSX,
        'src/index.css': 'body { margin: 0; }',
      });

      const service = createService(projectPath);
      await expect(service.cleanupBaseTemplate()).resolves.toBeUndefined();

      await expect(
        fs.pathExists(path.join(projectPath, 'public', 'favicon.svg'))
      ).resolves.toBe(true);
      const html = await fs.readFile(
        path.join(projectPath, 'index.html'),
        'utf-8'
      );
      expect(html).toContain('<title>DevBoiler | fixture-app</title>');
    });
  });

  describe('format script', () => {
    it('adds a "format" script and keeps the existing scripts', async () => {
      const projectPath = path.join(tempDir, 'fixture-app');
      await writeFixture(projectPath, { 'package.json': packageJsonFixture() });

      await asInternals(createService(projectPath)).addFormatScript();

      const packageJson = await readPackageJson(projectPath);
      expect(packageJson.scripts?.format).toBe('prettier --write .');
      expect(packageJson.scripts?.dev).toBe('vite');
      expect(packageJson.scripts?.build).toBe('tsc -b && vite build');
      expect(packageJson.scripts?.lint).toBe('eslint .');
    });

    it('is idempotent — the second run leaves package.json unchanged', async () => {
      const projectPath = path.join(tempDir, 'fixture-app');
      await writeFixture(projectPath, { 'package.json': packageJsonFixture() });

      const packageJsonPath = path.join(projectPath, 'package.json');
      await asInternals(createService(projectPath)).addFormatScript();
      const afterFirst = await fs.readFile(packageJsonPath, 'utf-8');

      await asInternals(createService(projectPath)).addFormatScript();
      const afterSecond = await fs.readFile(packageJsonPath, 'utf-8');

      expect(afterSecond).toBe(afterFirst);
    });

    it('does not overwrite an existing format script', async () => {
      const projectPath = path.join(tempDir, 'fixture-app');
      await writeFixture(projectPath, {
        'package.json': packageJsonFixture({
          dev: 'vite',
          format: 'prettier --write src',
        }),
      });

      await asInternals(createService(projectPath)).addFormatScript();

      const packageJson = await readPackageJson(projectPath);
      expect(packageJson.scripts?.format).toBe('prettier --write src');
    });

    it('warns instead of throwing when package.json is missing', async () => {
      const projectPath = path.join(tempDir, 'fixture-app');

      await expect(
        asInternals(createService(projectPath)).addFormatScript()
      ).resolves.toBeUndefined();
      await expect(
        fs.pathExists(path.join(projectPath, 'package.json'))
      ).resolves.toBe(false);
    });
  });

  describe('dependency placement (installOrRecord)', () => {
    it('records runtime packages under dependencies when --skip-install is set', async () => {
      const projectPath = path.join(tempDir, 'fixture-app');
      await scaffoldBaseProject(projectPath);

      const service = createService(projectPath, true);
      const resolveLatestVersion = stubVersionLookup(service);
      await service.addZustand();

      const packageJson = await readPackageJson(projectPath);
      expect(packageJson.dependencies).toEqual({ zustand: '^9.9.9' });
      expect(packageJson.devDependencies).toBeUndefined();
      expect(resolveLatestVersion).toHaveBeenCalledWith('zustand');

      await expect(
        fs.pathExists(
          path.join(projectPath, 'src', 'store', 'counterStore.ts')
        )
      ).resolves.toBe(true);
    });

    it('records build-time packages under devDependencies when --skip-install is set', async () => {
      const projectPath = path.join(tempDir, 'fixture-app');
      await scaffoldBaseProject(projectPath);

      const service = createService(projectPath, true);
      const resolveLatestVersion = stubVersionLookup(service);
      await service.addTailwind();

      const packageJson = await readPackageJson(projectPath);
      expect(packageJson.devDependencies).toEqual({
        tailwindcss: '^9.9.9',
        '@tailwindcss/vite': '^9.9.9',
      });
      expect(packageJson.dependencies).toBeUndefined();
      expect(resolveLatestVersion).toHaveBeenCalledWith('tailwindcss');
      expect(resolveLatestVersion).toHaveBeenCalledWith('@tailwindcss/vite');

      const viteConfig = await fs.readFile(
        path.join(projectPath, 'vite.config.ts'),
        'utf-8'
      );
      expect(viteConfig).toContain("import tailwindcss from '@tailwindcss/vite';");
      expect(viteConfig).toContain('plugins: [tailwindcss(), react()]');
    });

    it('keeps runtime and build-time packages in separate sections', async () => {
      const projectPath = path.join(tempDir, 'fixture-app');
      await scaffoldBaseProject(projectPath);

      const service = createService(projectPath, true);
      stubVersionLookup(service);
      await service.addZustand();
      await service.addEslintPrettier();

      const packageJson = await readPackageJson(projectPath);
      expect(packageJson.dependencies).toEqual({ zustand: '^9.9.9' });
      expect(packageJson.devDependencies).toEqual({
        prettier: '^9.9.9',
        'eslint-config-prettier': '^9.9.9',
      });
      expect(packageJson.scripts?.format).toBe('prettier --write .');

      // Upstream ESLint rules preserved, Prettier layered on top
      await expect(
        fs.pathExists(path.join(projectPath, 'eslint.config.base.js'))
      ).resolves.toBe(true);
      const eslintConfig = await fs.readFile(
        path.join(projectPath, 'eslint.config.js'),
        'utf-8'
      );
      expect(eslintConfig).toContain('eslint-config-prettier');
      await expect(
        fs.pathExists(path.join(projectPath, '.prettierrc'))
      ).resolves.toBe(true);
    });

    it('installs through the package manager when not skipping install', async () => {
      const projectPath = path.join(tempDir, 'fixture-app');
      await scaffoldBaseProject(projectPath);

      const addPackages = vi
        .spyOn(PackageManagerService.prototype, 'addPackages')
        .mockResolvedValue(undefined);
      const service = createService(projectPath, false);

      await service.addZustand();
      expect(addPackages).toHaveBeenCalledWith(
        ['zustand'],
        projectPath,
        false
      );

      await service.addTailwind();
      expect(addPackages).toHaveBeenCalledWith(
        ['tailwindcss', '@tailwindcss/vite'],
        projectPath,
        true
      );

      // Installed packages are not recorded into package.json
      const packageJson = await readPackageJson(projectPath);
      expect(packageJson.dependencies).toBeUndefined();
      expect(packageJson.devDependencies).toBeUndefined();
    });
  });

  describe('tsconfig alias patching (configurePathAliases)', () => {
    it('patches tsconfig.app.json with @ paths while preserving comments', async () => {
      const projectPath = path.join(tempDir, 'fixture-app');
      await writeFixture(projectPath, {
        'tsconfig.app.json': TSCONFIG_APP,
        'vite.config.ts': VITE_CONFIG,
      });

      await createService(projectPath).configurePathAliases();

      const tsconfig = await fs.readFile(
        path.join(projectPath, 'tsconfig.app.json'),
        'utf-8'
      );
      expect(tsconfig).toContain('"paths": { "@/*": ["./src/*"] },');
      // Comments survive the text-level patch (no JSON round-trip)
      expect(tsconfig).toContain(
        'Comments must survive the alias patching below.'
      );
      expect(tsconfig).toContain(
        'Bundler module resolution, as emitted by create-vite'
      );
      expect(tsconfig.indexOf('"paths"')).toBeGreaterThan(
        tsconfig.indexOf('"compilerOptions": {')
      );

      // vite.config.ts resolves the alias with fileURLToPath
      const viteConfig = await fs.readFile(
        path.join(projectPath, 'vite.config.ts'),
        'utf-8'
      );
      expect(viteConfig).toContain("import { fileURLToPath } from 'node:url';");
      expect(viteConfig).toContain(
        "'@': fileURLToPath(new URL('./src', import.meta.url))"
      );
    });

    it('falls back to the root tsconfig.json for older single-tsconfig templates', async () => {
      const projectPath = path.join(tempDir, 'fixture-app');
      await writeFixture(projectPath, {
        'tsconfig.json': TSCONFIG_ROOT,
        'vite.config.ts': VITE_CONFIG,
      });

      await createService(projectPath).configurePathAliases();

      const tsconfig = await fs.readFile(
        path.join(projectPath, 'tsconfig.json'),
        'utf-8'
      );
      expect(tsconfig).toContain('"paths": { "@/*": ["./src/*"] },');
      await expect(
        fs.pathExists(path.join(projectPath, 'tsconfig.app.json'))
      ).resolves.toBe(false);
    });

    it('is idempotent — patching twice produces the same file', async () => {
      const projectPath = path.join(tempDir, 'fixture-app');
      await writeFixture(projectPath, {
        'tsconfig.app.json': TSCONFIG_APP,
        'vite.config.ts': VITE_CONFIG,
      });

      const service = createService(projectPath);
      const tsconfigPath = path.join(projectPath, 'tsconfig.app.json');
      await service.configurePathAliases();
      const afterFirst = await fs.readFile(tsconfigPath, 'utf-8');

      await service.configurePathAliases();
      const afterSecond = await fs.readFile(tsconfigPath, 'utf-8');

      expect(afterSecond).toBe(afterFirst);
    });

    it('warns and leaves the file untouched when compilerOptions is missing', async () => {
      const projectPath = path.join(tempDir, 'fixture-app');
      const tsconfigWithoutOptions = '{\n  "include": ["src"]\n}\n';
      await writeFixture(projectPath, {
        'tsconfig.app.json': tsconfigWithoutOptions,
      });

      await expect(
        createService(projectPath).configurePathAliases()
      ).resolves.toBeUndefined();

      const tsconfig = await fs.readFile(
        path.join(projectPath, 'tsconfig.app.json'),
        'utf-8'
      );
      expect(tsconfig).toBe(tsconfigWithoutOptions);
      expect(tsconfig).not.toContain('"paths"');
    });
  });

  describe('TypeScript strict mode (enableStrictMode)', () => {
    it('adds strict to tsconfig.app.json without removing comments', async () => {
      const projectPath = path.join(tempDir, 'fixture-app');
      const withoutStrict = `{
  // Compiler options for src/
  "compilerOptions": {
    "target": "ES2022",
    "noEmit": true
  },
  "include": ["src"]
}
`;
      await writeFixture(projectPath, {
        'tsconfig.app.json': withoutStrict,
      });

      await createService(projectPath).enableStrictMode();

      const tsconfig = await fs.readFile(
        path.join(projectPath, 'tsconfig.app.json'),
        'utf-8'
      );
      expect(tsconfig).toContain('"strict": true,');
      expect(tsconfig).toContain('// Compiler options for src/');
      expect(tsconfig.indexOf('"strict": true')).toBeGreaterThan(
        tsconfig.indexOf('"compilerOptions": {')
      );
    });

    it('turns an explicit strict: false into true', async () => {
      const projectPath = path.join(tempDir, 'fixture-app');
      await writeFixture(projectPath, {
        'tsconfig.app.json': TSCONFIG_APP.replace(
          '"strict": true',
          '"strict": false'
        ),
      });

      await createService(projectPath).enableStrictMode();

      const tsconfig = await fs.readFile(
        path.join(projectPath, 'tsconfig.app.json'),
        'utf-8'
      );
      expect(tsconfig).toContain('"strict": true');
      expect(tsconfig).not.toContain('"strict": false');
    });

    it('is a no-op when strict is already enabled', async () => {
      const projectPath = path.join(tempDir, 'fixture-app');
      await writeFixture(projectPath, { 'tsconfig.app.json': TSCONFIG_APP });

      await createService(projectPath).enableStrictMode();

      await expect(
        fs.readFile(path.join(projectPath, 'tsconfig.app.json'), 'utf-8')
      ).resolves.toBe(TSCONFIG_APP);
    });

    it('falls back to the root tsconfig.json for older templates', async () => {
      const projectPath = path.join(tempDir, 'fixture-app');
      const withoutStrict = TSCONFIG_ROOT.replace(
        '"strict": true,',
        ''
      );
      await writeFixture(projectPath, { 'tsconfig.json': withoutStrict });

      await createService(projectPath).enableStrictMode();

      const tsconfig = await fs.readFile(
        path.join(projectPath, 'tsconfig.json'),
        'utf-8'
      );
      expect(tsconfig).toContain('"strict": true,');
    });

    it('warns and leaves the file untouched when compilerOptions is missing', async () => {
      const projectPath = path.join(tempDir, 'fixture-app');
      const withoutOptions = '{\n  "include": ["src"]\n}\n';
      await writeFixture(projectPath, { 'tsconfig.app.json': withoutOptions });

      await createService(projectPath).enableStrictMode();

      await expect(
        fs.readFile(path.join(projectPath, 'tsconfig.app.json'), 'utf-8')
      ).resolves.toBe(withoutOptions);
    });
  });

  describe('Node-compatible tooling pin (pinNodeCompatibleTooling)', () => {
    it('pins the template typescript-eslint range to 8.55.0', async () => {
      const projectPath = path.join(tempDir, 'fixture-app');
      await writeFixture(projectPath, {
        'package.json': `${JSON.stringify(
          {
            name: 'fixture-app',
            devDependencies: {
              eslint: '^9.39.1',
              'typescript-eslint': '^8.48.0',
            },
          },
          null,
          2
        )}\n`,
      });

      await createService(projectPath).pinNodeCompatibleTooling();

      const packageJson = await readPackageJson(projectPath);
      expect(packageJson.devDependencies?.['typescript-eslint']).toBe('8.55.0');
      expect(packageJson.devDependencies?.eslint).toBe('^9.39.1');
    });

    it('leaves a different major alone', async () => {
      const projectPath = path.join(tempDir, 'fixture-app');
      const packageJson = `${JSON.stringify(
        {
          name: 'fixture-app',
          devDependencies: { 'typescript-eslint': '^9.1.0' },
        },
        null,
        2
      )}\n`;
      await writeFixture(projectPath, { 'package.json': packageJson });

      await createService(projectPath).pinNodeCompatibleTooling();

      await expect(
        fs.readFile(path.join(projectPath, 'package.json'), 'utf-8')
      ).resolves.toBe(packageJson);
    });

    it('leaves ESLint 10 templates alone', async () => {
      const projectPath = path.join(tempDir, 'fixture-app');
      const packageJson = `${JSON.stringify(
        {
          name: 'fixture-app',
          devDependencies: {
            eslint: '^10.17.0',
            'typescript-eslint': '^8.76.0',
          },
        },
        null,
        2
      )}\n`;
      await writeFixture(projectPath, { 'package.json': packageJson });

      await createService(projectPath).pinNodeCompatibleTooling();

      await expect(
        fs.readFile(path.join(projectPath, 'package.json'), 'utf-8')
      ).resolves.toBe(packageJson);
    });

    it('does nothing when typescript-eslint is absent', async () => {
      const projectPath = path.join(tempDir, 'fixture-app');
      const packageJson = `${JSON.stringify(
        { name: 'fixture-app', devDependencies: {} },
        null,
        2
      )}\n`;
      await writeFixture(projectPath, { 'package.json': packageJson });

      await createService(projectPath).pinNodeCompatibleTooling();

      await expect(
        fs.readFile(path.join(projectPath, 'package.json'), 'utf-8')
      ).resolves.toBe(packageJson);
    });
  });
});



