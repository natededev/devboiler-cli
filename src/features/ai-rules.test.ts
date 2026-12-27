import fs from 'fs-extra';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AGENTS_PATH,
  DEFAULT_AI_TOOLS,
  MANAGED_BEGIN,
  MANAGED_END,
  applyManagedBlock,
  collectProjectFacts,
  createProjectSnapshot,
  generateAgentsContent,
  hasManagedBlock,
  parseAiTools,
  planAgentsRefresh,
  planAiRulesFiles,
  mergePlans,
} from '../services/aiRules.js';
import { applyPlan } from './apply.js';
import { buildPreviewLines, runAdd } from './runAdd.js';
import { reactRouterFeature } from './react-router.js';
import { aiRulesFeature } from './ai-rules.js';
import { loadProjectContext } from './project.js';

// ---------------------------- fixtures ----------------------------

const BASE_SCRIPTS = {
  dev: 'vite',
  build: 'tsc -b && vite build',
  lint: 'eslint .',
  preview: 'vite preview',
};

const BASE_DEPENDENCIES = {
  react: '^19.1.0',
  'react-dom': '^19.1.0',
};

const BASE_DEV_DEPENDENCIES = {
  vite: '^7.0.0',
  '@vitejs/plugin-react': '^4.6.0',
  typescript: '~5.8.3',
};

function packageJsonFixture(
  overrides: Record<string, unknown> = {}
): string {
  return `${JSON.stringify(
    {
      name: 'fixture-app',
      private: true,
      version: '0.0.0',
      scripts: BASE_SCRIPTS,
      dependencies: BASE_DEPENDENCIES,
      devDependencies: BASE_DEV_DEPENDENCIES,
      ...overrides,
    },
    null,
    2
  )}\n`;
}

const VITE_CONFIG = `import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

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

const APP_TSX = `function App() {
  return <main>Hello</main>;
}

export default App;
`;

const STRICT_TSCONFIG = `{
  "compilerOptions": {
    "strict": true
  }
}
`;

const ALIASED_TSCONFIG = `{
  "compilerOptions": {
    "strict": true,
    "paths": { "@/*": ["./src/*"] }
  }
}
`;

// ---------------------------- helpers ----------------------------

let tempDir = '';

beforeEach(async () => {
  tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'devboiler-ai-test-'));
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

/**
 * Only-React fixture: no Tailwind, no Zustand, no router, no Prettier.
 */
async function scaffoldSimpleProject(projectPath: string): Promise<void> {
  await writeFixture(projectPath, {
    'package.json': packageJsonFixture(),
    'vite.config.ts': VITE_CONFIG,
    'tsconfig.app.json': STRICT_TSCONFIG,
    'src/main.tsx': MAIN_TSX,
    'src/App.tsx': APP_TSX,
    'src/index.css': 'body {\n  margin: 0;\n}\n',
  });
}

/**
 * Full-stack fixture: Tailwind v4, Zustand, React Router, Prettier, alias.
 */
async function scaffoldFullStackProject(projectPath: string): Promise<void> {
  await writeFixture(projectPath, {
    'package.json': packageJsonFixture({
      scripts: { ...BASE_SCRIPTS, format: 'prettier --write .' },
      dependencies: {
        ...BASE_DEPENDENCIES,
        zustand: '^5.0.0',
        'react-router-dom': '^7.6.0',
      },
      devDependencies: {
        ...BASE_DEV_DEPENDENCIES,
        tailwindcss: '^4.1.0',
        '@tailwindcss/vite': '^4.1.0',
        prettier: '^3.5.0',
        'eslint-config-prettier': '^10.0.0',
        eslint: '^9.0.0',
      },
    }),
    'vite.config.ts': `import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [tailwindcss(), react()],
});
`,
    'tsconfig.app.json': ALIASED_TSCONFIG,
    'src/main.tsx': MAIN_TSX,
    'src/App.tsx': APP_TSX,
    'src/index.css': '@import "tailwindcss";\n',
    'src/store/counterStore.ts': 'export const useCounterStore = () => 0;\n',
    'src/router.tsx': 'export const router = null;\n',
    'src/components/Button.tsx': 'export function Button() {\n  return <button />;\n}\n',
    'eslint.config.js': 'export default [];\n',
    '.prettierrc': '{ "semi": true }\n',
  });
}

async function factsFor(projectPath: string) {
  const snapshot = await createProjectSnapshot(projectPath, 'npm');
  return collectProjectFacts(snapshot);
}


// ---------------------------- content generation ----------------------------

describe('AGENTS.md content generation', () => {
  it('describes a plain React project without inventing tooling', async () => {
    const projectPath = path.join(tempDir, 'simple');
    await scaffoldSimpleProject(projectPath);

    const content = generateAgentsContent(await factsFor(projectPath));

    expect(content).toContain('# AGENTS.md');
    expect(content).toContain('<!-- Describe what this project does -->');
    expect(content).toContain('- React 19');
    expect(content).toContain('- Vite 7');
    expect(content).toContain('TypeScript with strict mode enabled');

    // Real scripts only
    expect(content).toContain('`npm run dev`');
    expect(content).toContain('`npm run build`');
    expect(content).toContain('`npm run lint`');
    expect(content).toContain('`npm run preview`');
    expect(content).not.toContain('`npm run format`');
    expect(content).not.toContain('`npm run test`');

    // Nothing that is not actually configured
    expect(content).not.toContain('Tailwind');
    expect(content).not.toContain('Zustand');
    expect(content).not.toContain('React Router');
    expect(content).not.toContain('src/store');
    expect(content).not.toContain('src/router.tsx');
    expect(content).not.toContain('`@/` alias');
    expect(content).not.toContain('Prettier');
  });

  it('describes every detected layer in a full-stack project', async () => {
    const projectPath = path.join(tempDir, 'full');
    await scaffoldFullStackProject(projectPath);

    const content = generateAgentsContent(await factsFor(projectPath));

    expect(content).toContain('Tailwind CSS v4');
    expect(content).toContain('no `tailwind.config` file');
    expect(content).toContain('Zustand for state management');
    expect(content).toContain('React Router for routing');
    expect(content).toContain('Prettier for formatting');
    expect(content).toContain('`npm run format`');
    expect(content).toContain('`npm run dev`');
    expect(content).toContain('`@/` alias');
    expect(content).toContain('`src/store/`');
    expect(content).toContain('`src/router.tsx`');
    expect(content).toContain('`src/components/`');
    expect(content).toContain('Zustand stores live in `src/store/`');
    expect(content).toContain('Routes are defined in `src/router.tsx`');

    // Scripts match package.json exactly, and the file stays small.
    const scriptLines = content
      .split('\n')
      .filter((line) => line.includes('`npm run '));
    expect(scriptLines).toHaveLength(5);
    expect(content.split('\n').length).toBeLessThanOrEqual(100);
  });

  it('uses the detected package manager in the commands', async () => {
    const projectPath = path.join(tempDir, 'pnpm-app');
    await scaffoldSimpleProject(projectPath);
    await fs.writeFile(
      path.join(projectPath, 'pnpm-lock.yaml'),
      'lockfileVersion: 9\n'
    );

    const snapshot = await createProjectSnapshot(projectPath, 'pnpm');
    const content = generateAgentsContent(await collectProjectFacts(snapshot));

    expect(content).toContain('`pnpm dev`');
    expect(content).toContain('`pnpm build`');
    expect(content).toContain('`pnpm install`');
    expect(content).not.toContain('`npm run dev`');
  });
});

// ---------------------------- tool targets ----------------------------

describe('AI tool targets', () => {
  it('always writes AGENTS.md and only CLAUDE.md for the default tools', async () => {
    const projectPath = path.join(tempDir, 'targets');
    await scaffoldSimpleProject(projectPath);
    const snapshot = await createProjectSnapshot(projectPath, 'npm');

    const files = await planAiRulesFiles(snapshot, DEFAULT_AI_TOOLS);

    expect(files.map((file) => file.path)).toEqual([AGENTS_PATH, 'CLAUDE.md']);
    expect(files.every((file) => file.mode === 'create')).toBe(true);
    const claude = files.find((file) => file.path === 'CLAUDE.md');
    expect(claude?.content).toContain('@AGENTS.md');
  });

  it('writes one file per tool and no file for cursor', async () => {
    const projectPath = path.join(tempDir, 'all-tools');
    await scaffoldSimpleProject(projectPath);
    const snapshot = await createProjectSnapshot(projectPath, 'npm');

    const files = await planAiRulesFiles(snapshot, [
      'claude',
      'gemini',
      'copilot',
      'cline',
      'cursor',
    ]);
    const paths = files.map((file) => file.path);

    expect(paths).toEqual([
      'AGENTS.md',
      'CLAUDE.md',
      'GEMINI.md',
      '.github/copilot-instructions.md',
      '.clinerules/devboiler.md',
    ]);
    expect(
      paths.some((filePath) => filePath.toLowerCase().includes('cursor'))
    ).toBe(false);

    const gemini = files.find((file) => file.path === 'GEMINI.md');
    expect(gemini?.content).toContain('@AGENTS.md');
    const copilot = files.find(
      (file) => file.path === '.github/copilot-instructions.md'
    );
    expect(copilot?.content).toContain('AGENTS.md');
    expect(copilot?.content).toContain('React 19');
    const cline = files.find(
      (file) => file.path === '.clinerules/devboiler.md'
    );
    const agents = files.find((file) => file.path === 'AGENTS.md');
    expect(cline?.content).toBe(agents?.content);
  });
});

// ---------------------------- managed block ----------------------------

describe('managed block', () => {
  it('creates a new block when the file does not exist', () => {
    const result = applyManagedBlock(null, '# Title\n\nBody');
    expect(result.mode).toBe('create');
    expect(result.content).toBe(
      `${MANAGED_BEGIN}\n# Title\n\nBody\n${MANAGED_END}\n`
    );
  });

  it('replaces only the text between the markers, leaving user text intact', () => {
    const existing = `User intro\n\n${MANAGED_BEGIN}\nold content\n${MANAGED_END}\n\nUser outro\n`;

    const result = applyManagedBlock(existing, '# New\n\nFresh');

    expect(result.mode).toBe('update');
    expect(result.content).toContain('User intro');
    expect(result.content).toContain('User outro');
    expect(result.content).toContain('Fresh');
    expect(result.content).not.toContain('old content');
    expect(result.content.startsWith('User intro\n\n')).toBe(true);
    expect(result.content.endsWith('\n\nUser outro\n')).toBe(true);
  });

  it('appends a block to a file without markers and never rewrites it', () => {
    const existing = '# My own rules\n\n- Keep this line\n';

    const result = applyManagedBlock(existing, '# Generated');

    expect(result.mode).toBe('append');
    expect(result.content.startsWith(existing)).toBe(true);
    expect(result.content).toContain(MANAGED_BEGIN);
    expect(result.content).toContain('# Generated');
    expect(hasManagedBlock(result.content)).toBe(true);
  });

  it('is idempotent: applying the same content twice reports unchanged', () => {
    const first = applyManagedBlock('Existing notes\n', '# Generated\n\n- one');
    const second = applyManagedBlock(first.content, '# Generated\n\n- one');

    expect(second.mode).toBe('unchanged');
    expect(second.content).toBe(first.content);
  });
});

// ---------------------------- parsing ----------------------------

describe('parseAiTools', () => {
  it('expands all to every tool in canonical order', () => {
    expect(parseAiTools('all')).toEqual([
      'claude',
      'gemini',
      'copilot',
      'cline',
      'cursor',
    ]);
  });

  it('normalizes case, whitespace, and duplicates', () => {
    expect(parseAiTools(' Gemini, claude ,gemini')).toEqual([
      'claude',
      'gemini',
    ]);
  });

  it('rejects unknown tool ids with a helpful message', () => {
    expect(() => parseAiTools('claude,gpt5')).toThrow('Unknown AI tool');
    expect(() => parseAiTools('')).toThrow('No AI tools given');
  });
});


// ---------------------------- plans, refresh, rollback ----------------------------

describe('ai-rules plan and idempotency', () => {
  it('creates the files through applyPlan and reports no diff on a second run', async () => {
    const projectPath = path.join(tempDir, 'idempotent');
    await scaffoldSimpleProject(projectPath);
    const project = await loadProjectContext(projectPath);
    const plan = await aiRulesFeature.plan({
      ...project,
      aiTools: ['claude'],
    });

    expect(plan.creates.map((file) => file.path)).toEqual([
      'AGENTS.md',
      'CLAUDE.md',
    ]);
    expect(plan.modifies).toHaveLength(0);

    await applyPlan({ projectRoot: projectPath, plan, packageManager: 'npm' });

    const secondPlan = await aiRulesFeature.plan({
      ...project,
      aiTools: ['claude'],
    });
    expect(secondPlan.creates).toHaveLength(0);
    expect(secondPlan.modifies).toHaveLength(0);

    const presence = await aiRulesFeature.detect({
      ...project,
      aiTools: ['claude'],
    });
    expect(presence.present).toBe(true);
  });

  it('appends to an existing AGENTS.md without markers instead of rewriting it', async () => {
    const projectPath = path.join(tempDir, 'append');
    await scaffoldSimpleProject(projectPath);
    const existing = '# Team conventions\n\n- Keep PRs small\n';
    await fs.writeFile(path.join(projectPath, AGENTS_PATH), existing);

    const project = await loadProjectContext(projectPath);
    const plan = await aiRulesFeature.plan({
      ...project,
      aiTools: ['claude'],
    });
    const agentsModify = plan.modifies.find(
      (file) => file.path === AGENTS_PATH
    );

    expect(agentsModify).toBeDefined();
    expect(agentsModify?.after.startsWith(existing)).toBe(true);
    expect(agentsModify?.after).toContain(MANAGED_BEGIN);
    expect(plan.creates.some((file) => file.path === AGENTS_PATH)).toBe(false);
  });
});

describe('AGENTS.md auto-refresh', () => {
  async function seedAgentsFile(projectPath: string): Promise<string> {
    const snapshot = await createProjectSnapshot(projectPath, 'npm');
    const facts = await collectProjectFacts(snapshot);
    const userNotes = '# My notes\n\n- Keep this line\n\n';
    const content = `${userNotes}${
      applyManagedBlock(null, generateAgentsContent(facts)).content
    }`;
    await fs.writeFile(path.join(projectPath, AGENTS_PATH), content);
    return content;
  }

  it('refreshes AGENTS.md in the same plan when a feature is added', async () => {
    const projectPath = path.join(tempDir, 'refresh');
    await scaffoldSimpleProject(projectPath);
    await seedAgentsFile(projectPath);

    const result = await runAdd({
      projectRoot: projectPath,
      featureId: 'zustand',
      yes: true,
      output: () => undefined,
      installPackages: vi.fn(async () => undefined),
    });

    expect(result.status).toBe('applied');
    const agentsModify = result.plan?.modifies.find(
      (file) => file.path === AGENTS_PATH
    );
    expect(agentsModify).toBeDefined();

    const after = await fs.readFile(path.join(projectPath, AGENTS_PATH), 'utf-8');
    expect(after.startsWith('# My notes')).toBe(true);
    expect(after).toContain('Zustand');
    expect(after).toContain('src/store/');
    expect(after).toContain(MANAGED_BEGIN);

    // The refresh appears in the same preview as the feature itself.
    const plan = result.plan;
    if (!plan) {
      throw new Error('expected a plan result');
    }
    const preview = buildPreviewLines(plan).join('\n');
    expect(preview).toContain('AGENTS.md');
    expect(preview).toContain('src/store/counterStore.ts');
  });

  it('describes the router in AGENTS.md when react-router is added', async () => {
    const projectPath = path.join(tempDir, 'refresh-router');
    await scaffoldSimpleProject(projectPath);
    await seedAgentsFile(projectPath);

    const result = await runAdd({
      projectRoot: projectPath,
      featureId: 'react-router',
      yes: true,
      output: () => undefined,
      installPackages: vi.fn(async () => undefined),
    });

    expect(result.status).toBe('applied');
    const after = await fs.readFile(path.join(projectPath, AGENTS_PATH), 'utf-8');
    expect(after).toContain('React Router');
    expect(after).toContain('src/router.tsx');
  });

  it('does nothing when AGENTS.md has no managed block', async () => {
    const projectPath = path.join(tempDir, 'no-block');
    await scaffoldSimpleProject(projectPath);
    await fs.writeFile(
      path.join(projectPath, AGENTS_PATH),
      '# Hand-written notes\n'
    );

    const result = await runAdd({
      projectRoot: projectPath,
      featureId: 'zustand',
      yes: true,
      output: () => undefined,
      installPackages: vi.fn(async () => undefined),
    });

    expect(result.status).toBe('applied');
    expect(
      result.plan?.modifies.some((file) => file.path === AGENTS_PATH)
    ).toBe(false);
    const after = await fs.readFile(path.join(projectPath, AGENTS_PATH), 'utf-8');
    expect(after).toBe('# Hand-written notes\n');
  });
});


describe('AGENTS.md refresh rollback', () => {
  it('rolls the refresh back together with a failed feature', async () => {
    const projectPath = path.join(tempDir, 'rollback');
    await scaffoldSimpleProject(projectPath);

    const snapshotForSeed = await createProjectSnapshot(projectPath, 'npm');
    const facts = await collectProjectFacts(snapshotForSeed);
    const before = applyManagedBlock(
      null,
      generateAgentsContent(facts)
    ).content;
    await fs.writeFile(path.join(projectPath, AGENTS_PATH), before);

    const project = await loadProjectContext(projectPath);
    const basePlan = await reactRouterFeature.plan(project);
    const snapshot = await createProjectSnapshot(projectPath, 'npm');
    const refresh = await planAgentsRefresh(snapshot, basePlan);
    expect(refresh).not.toBeNull();
    if (!refresh) {
      throw new Error('expected an AGENTS.md refresh plan');
    }
    const merged = mergePlans(basePlan, refresh);
    expect(merged.modifies.some((file) => file.path === AGENTS_PATH)).toBe(true);

    const installPackages = vi.fn(async () => {
      throw new Error('registry unreachable');
    });

    await expect(
      applyPlan({
        projectRoot: projectPath,
        plan: merged,
        packageManager: 'npm',
        installPackages,
      })
    ).rejects.toThrow('registry unreachable');

    const after = await fs.readFile(path.join(projectPath, AGENTS_PATH), 'utf-8');
    expect(after).toBe(before);
    await expect(
      fs.pathExists(path.join(projectPath, 'src', 'router.tsx'))
    ).resolves.toBe(false);
  });
});

describe('runAdd ai-rules', () => {
  it('defaults to claude in headless runs and reports cursor does not add a file', async () => {
    const projectPath = path.join(tempDir, 'add-default');
    await scaffoldSimpleProject(projectPath);

    const result = await runAdd({
      projectRoot: projectPath,
      featureId: 'ai-rules',
      yes: true,
      output: () => undefined,
      installPackages: vi.fn(async () => undefined),
    });

    expect(result.status).toBe('applied');
    await expect(
      fs.pathExists(path.join(projectPath, AGENTS_PATH))
    ).resolves.toBe(true);
    await expect(
      fs.pathExists(path.join(projectPath, 'CLAUDE.md'))
    ).resolves.toBe(true);
    await expect(
      fs.pathExists(path.join(projectPath, 'GEMINI.md'))
    ).resolves.toBe(false);

    const cursorPath = path.join(tempDir, 'add-cursor');
    await scaffoldSimpleProject(cursorPath);
    const cursorResult = await runAdd({
      projectRoot: cursorPath,
      featureId: 'ai-rules',
      yes: true,
      aiTools: ['cursor'],
      output: () => undefined,
      installPackages: vi.fn(async () => undefined),
    });
    expect(cursorResult.plan?.notes.join('\n')).toContain(
      'Cursor reads AGENTS.md directly'
    );
    await expect(
      fs.pathExists(path.join(cursorPath, 'CLAUDE.md'))
    ).resolves.toBe(false);
  });

  it('shows the multi-select when no tools were passed and --yes is absent', async () => {
    const projectPath = path.join(tempDir, 'select');
    await scaffoldSimpleProject(projectPath);
    const selectAiTools = vi.fn(async () => ['gemini']);

    const result = await runAdd({
      projectRoot: projectPath,
      featureId: 'ai-rules',
      output: () => undefined,
      confirm: async () => true,
      selectAiTools,
      installPackages: vi.fn(async () => undefined),
    });

    expect(selectAiTools).toHaveBeenCalledTimes(1);
    expect(result.status).toBe('applied');
    await expect(
      fs.pathExists(path.join(projectPath, 'GEMINI.md'))
    ).resolves.toBe(true);
    await expect(
      fs.pathExists(path.join(projectPath, 'CLAUDE.md'))
    ).resolves.toBe(false);
  });

  it('is a no-op (already present) on a second run', async () => {
    const projectPath = path.join(tempDir, 'second-run');
    await scaffoldSimpleProject(projectPath);

    await runAdd({
      projectRoot: projectPath,
      featureId: 'ai-rules',
      yes: true,
      output: () => undefined,
      installPackages: vi.fn(async () => undefined),
    });

    const second = await runAdd({
      projectRoot: projectPath,
      featureId: 'ai-rules',
      yes: true,
      output: () => undefined,
      installPackages: vi.fn(async () => undefined),
    });
    expect(second.status).toBe('already-present');
  });
});

