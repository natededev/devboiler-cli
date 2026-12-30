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
  describeLintScript,
  generateAgentsDocument,
  generateAgentsManagedContent,
  hasManagedBlock,
  inspectManagedMarkers,
  parseAiTools,
  planAgentsRefresh,
  planAiRulesFiles,
  mergePlans,
} from '../services/aiRules.js';
import { applyPlan } from './apply.js';
import { buildPreviewLines, runAdd } from './runAdd.js';
import { renderUnifiedDiff } from './diff.js';
import { reactRouterFeature } from './react-router.js';
import { aiRulesFeature } from './ai-rules.js';
import { loadProjectContext } from './project.js';
import type { AiTool } from '../types/index.js';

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

/**
 * Replace the `lint` script, the way a create-vite Oxlint template differs
 * from its ESLint variant.
 */
async function setLintScript(
  projectPath: string,
  command: string
): Promise<void> {
  const packageJsonPath = path.join(projectPath, 'package.json');
  const packageJson = await fs.readJson(packageJsonPath);
  packageJson.scripts = { ...(packageJson.scripts ?? {}), lint: command };
  await fs.writeJson(packageJsonPath, packageJson, { spaces: 2 });
}

async function agentsDocumentFor(projectPath: string) {
  return generateAgentsDocument(await factsFor(projectPath));
}

async function createAgentsFiles(projectPath: string): Promise<void> {
  const project = await loadProjectContext(projectPath);
  const plan = await aiRulesFeature.plan({ ...project, aiTools: ['claude'] });
  await applyPlan({ projectRoot: projectPath, plan, packageManager: 'npm' });
}

function contentBetweenMarkers(content: string): string {
  const begin = content.indexOf(MANAGED_BEGIN);
  const end = content.indexOf(MANAGED_END);
  return content.slice(begin + MANAGED_BEGIN.length, end).trim();
}


// ---------------------------- content generation ----------------------------

describe('AGENTS.md content generation', () => {
  it('describes a plain React project without inventing tooling', async () => {
    const projectPath = path.join(tempDir, 'simple');
    await scaffoldSimpleProject(projectPath);

    const document = await agentsDocumentFor(projectPath);
    const content = `${document.intro ?? ''}\n\n${document.managed}`;

    expect(document.intro).toContain('# AGENTS.md');
    expect(document.intro).toContain('<!-- Describe what this project does -->');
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

    const document = await agentsDocumentFor(projectPath);
    const content = `${document.intro ?? ''}\n\n${document.managed}`;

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

  it('only uses an alias import example from a file that exists', async () => {
    const fullPath = path.join(tempDir, 'alias-full');
    await scaffoldFullStackProject(fullPath);
    const full = await agentsDocumentFor(fullPath);
    expect(full.managed).toContain(
      "import { useCounterStore } from '@/store/counterStore'"
    );
    expect(full.managed).not.toContain('components/Button');

    const barePath = path.join(tempDir, 'alias-bare');
    await scaffoldSimpleProject(barePath);
    await fs.writeFile(
      path.join(barePath, 'tsconfig.app.json'),
      ALIASED_TSCONFIG
    );
    const bare = await agentsDocumentFor(barePath);
    expect(bare.managed).toContain(
      '- Import through the `@/` alias, which maps to `src/`.'
    );
    expect(bare.managed).not.toContain('for example');
  });

  it('uses the detected package manager in the commands', async () => {
    const projectPath = path.join(tempDir, 'pnpm-app');
    await scaffoldSimpleProject(projectPath);
    await fs.writeFile(
      path.join(projectPath, 'pnpm-lock.yaml'),
      'lockfileVersion: 9\n'
    );

    const snapshot = await createProjectSnapshot(projectPath, 'pnpm');
    const content = generateAgentsManagedContent(
      await collectProjectFacts(snapshot)
    );

    expect(content).toContain('`pnpm dev`');
    expect(content).toContain('`pnpm build`');
    expect(content).toContain('`pnpm install`');
    expect(content).not.toContain('`npm run dev`');
  });

  it('names the linter the lint script actually runs', async () => {
    const oxlintPath = path.join(tempDir, 'lint-oxlint');
    await scaffoldSimpleProject(oxlintPath);
    await setLintScript(oxlintPath, 'oxlint');
    const oxlint = generateAgentsManagedContent(await factsFor(oxlintPath));
    expect(oxlint).toContain('`npm run lint` — run oxlint');
    expect(oxlint).not.toContain('run ESLint');

    const eslintPath = path.join(tempDir, 'lint-eslint');
    await scaffoldSimpleProject(eslintPath);
    const eslint = generateAgentsManagedContent(await factsFor(eslintPath));
    expect(eslint).toContain('`npm run lint` — run ESLint');

    const otherPath = path.join(tempDir, 'lint-other');
    await scaffoldSimpleProject(otherPath);
    await setLintScript(otherPath, 'biome check');
    const other = generateAgentsManagedContent(await factsFor(otherPath));
    expect(other).toContain('`npm run lint` — run the linter');
    expect(other).not.toContain('run ESLint');
    expect(other).not.toContain('run oxlint');
  });
});

describe('lint script description', () => {
  it('picks the linter from the command and stays neutral otherwise', () => {
    expect(describeLintScript('oxlint')).toBe('run oxlint');
    expect(describeLintScript('oxlint --deny-warnings')).toBe('run oxlint');
    expect(describeLintScript('eslint .')).toBe('run ESLint');
    expect(describeLintScript('eslint . --max-warnings 0')).toBe('run ESLint');
    expect(describeLintScript('oxlint && eslint .')).toBe('run oxlint');
    expect(describeLintScript('biome check')).toBe('run the linter');
    expect(describeLintScript('')).toBe('run the linter');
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
    expect(cline?.content).toContain('# Cline rules');
    expect(contentBetweenMarkers(cline?.content ?? '')).toBe(
      contentBetweenMarkers(agents?.content ?? '')
    );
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

  it('writes a user-owned intro outside the markers only when creating', () => {
    const intro =
      '# AGENTS.md\n\n## Project overview\n\n<!-- Describe what this project does -->';

    const created = applyManagedBlock(null, '## Stack\n\n- React 19', intro);
    expect(created.mode).toBe('create');
    const begin = created.content.indexOf(MANAGED_BEGIN);
    const end = created.content.indexOf(MANAGED_END);
    const outside = created.content.slice(0, begin);
    const inside = created.content.slice(begin + MANAGED_BEGIN.length, end);
    expect(outside).toContain('# AGENTS.md');
    expect(outside).toContain('<!-- Describe what this project does -->');
    expect(inside).not.toContain('## Project overview');
    expect(inside).toContain('- React 19');

    // Editing the intro and refreshing keeps the edit and replaces the block
    const edited = created.content.replace(
      '<!-- Describe what this project does -->',
      'This app tracks coffee orders.'
    );
    const refreshed = applyManagedBlock(
      edited,
      '## Stack\n\n- React 19\n- Vite 7',
      intro
    );
    expect(refreshed.mode).toBe('update');
    expect(refreshed.content).toContain('This app tracks coffee orders.');
    expect(refreshed.content).not.toContain(
      '<!-- Describe what this project does -->'
    );
    expect(refreshed.content).toContain('- Vite 7');
    expect(
      refreshed.content.slice(0, refreshed.content.indexOf(MANAGED_BEGIN))
    ).toContain('This app tracks coffee orders.');

    // Appending to a file without markers must not add the intro
    const appended = applyManagedBlock(
      '# Existing notes\n',
      '## Stack\n\n- React',
      intro
    );
    expect(appended.mode).toBe('append');
    expect(appended.content).not.toContain('## Project overview');
    expect(appended.content.startsWith('# Existing notes\n')).toBe(true);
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

// ---------------------------- user-owned content ----------------------------

describe('user-owned AGENTS.md content', () => {
  it('keeps title, intro, and project overview outside the managed block', async () => {
    const projectPath = path.join(tempDir, 'ownership-shape');
    await scaffoldSimpleProject(projectPath);
    await createAgentsFiles(projectPath);

    const content = await fs.readFile(
      path.join(projectPath, AGENTS_PATH),
      'utf-8'
    );
    const begin = content.indexOf(MANAGED_BEGIN);
    const end = content.indexOf(MANAGED_END);
    expect(begin).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(begin);

    const before = content.slice(0, begin);
    const inside = content.slice(begin + MANAGED_BEGIN.length, end);
    expect(before).toContain('# AGENTS.md');
    expect(before).toContain('## Project overview');
    expect(before).toContain('<!-- Describe what this project does -->');
    expect(inside).not.toContain('## Project overview');
    expect(inside).not.toContain('Describe what this project does');
    expect(inside).toContain('## Stack');
    expect(inside).toContain('## Rules for the assistant');
  });

  it('preserves edited overview text across add ai-rules, then reports no diff', async () => {
    const projectPath = path.join(tempDir, 'ownership-refresh');
    await scaffoldSimpleProject(projectPath);
    await createAgentsFiles(projectPath);

    const agentsPath = path.join(projectPath, AGENTS_PATH);
    const seeded = await fs.readFile(agentsPath, 'utf-8');
    const edited = seeded.replace(
      '<!-- Describe what this project does -->',
      'This app tracks coffee orders.'
    );
    await fs.writeFile(agentsPath, edited);

    // A new folder changes the managed Structure section on the next run.
    await fs.ensureDir(path.join(projectPath, 'src', 'components'));
    await fs.writeFile(
      path.join(projectPath, 'src', 'components', 'Button.tsx'),
      'export function Button() { return <button />; }\n'
    );

    const first = await runAdd({
      projectRoot: projectPath,
      featureId: 'ai-rules',
      yes: true,
      output: () => undefined,
      installPackages: vi.fn(async () => undefined),
    });
    expect(first.status).toBe('applied');

    const refreshed = await fs.readFile(agentsPath, 'utf-8');
    expect(refreshed).toContain('This app tracks coffee orders.');
    expect(refreshed).not.toContain(
      '<!-- Describe what this project does -->'
    );
    expect(refreshed).toContain('`src/components/`');

    const second = await runAdd({
      projectRoot: projectPath,
      featureId: 'ai-rules',
      yes: true,
      output: () => undefined,
      installPackages: vi.fn(async () => undefined),
    });
    expect(second.status).toBe('already-present');
    await expect(fs.readFile(agentsPath, 'utf-8')).resolves.toBe(refreshed);
  });

  it('preserves edited overview text across the auto-refresh after add zustand', async () => {
    const projectPath = path.join(tempDir, 'ownership-autorefresh');
    await scaffoldSimpleProject(projectPath);
    await createAgentsFiles(projectPath);

    const agentsPath = path.join(projectPath, AGENTS_PATH);
    const seeded = await fs.readFile(agentsPath, 'utf-8');
    await fs.writeFile(
      agentsPath,
      seeded.replace(
        '<!-- Describe what this project does -->',
        'My coffee app, used by the whole team.'
      )
    );

    const result = await runAdd({
      projectRoot: projectPath,
      featureId: 'zustand',
      yes: true,
      output: () => undefined,
      installPackages: vi.fn(async () => undefined),
    });
    expect(result.status).toBe('applied');

    const refreshed = await fs.readFile(agentsPath, 'utf-8');
    expect(refreshed).toContain('My coffee app, used by the whole team.');
    expect(refreshed).not.toContain(
      '<!-- Describe what this project does -->'
    );
    expect(refreshed).toContain('Zustand for state management');
    expect(refreshed).toContain('src/store/');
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
    const document = generateAgentsDocument(facts);
    const userNotes = '# My notes\n\n- Keep this line\n\n';
    const content = `${userNotes}${
      applyManagedBlock(null, document.managed, document.intro).content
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

  it('describes the planned Tailwind version as v4, not a placeholder', async () => {
    const projectPath = path.join(tempDir, 'refresh-tailwind');
    await scaffoldSimpleProject(projectPath);
    await seedAgentsFile(projectPath);

    const result = await runAdd({
      projectRoot: projectPath,
      featureId: 'tailwind',
      yes: true,
      output: () => undefined,
      installPackages: vi.fn(async () => undefined),
    });

    expect(result.status).toBe('applied');
    const after = await fs.readFile(path.join(projectPath, AGENTS_PATH), 'utf-8');
    expect(after).toContain('Tailwind CSS v4');
    expect(after).not.toContain('Tailwind CSS v0');

    // The preview and the written file come from the same planned content.
    const agentsModify = result.plan?.modifies.find(
      (file) => file.path === AGENTS_PATH
    );
    expect(agentsModify?.after).toBe(after);
  });

  it('refreshes the lint description when the project switches linters', async () => {
    const projectPath = path.join(tempDir, 'refresh-lint');
    await scaffoldSimpleProject(projectPath);
    const seeded = await seedAgentsFile(projectPath);
    expect(seeded).toContain('`npm run lint` — run ESLint');

    // The project now runs Oxlint, like create-vite's default React template.
    await setLintScript(projectPath, 'oxlint');

    const result = await runAdd({
      projectRoot: projectPath,
      featureId: 'zustand',
      yes: true,
      output: () => undefined,
      installPackages: vi.fn(async () => undefined),
    });

    expect(result.status).toBe('applied');
    const after = await fs.readFile(path.join(projectPath, AGENTS_PATH), 'utf-8');
    expect(after).toContain('`npm run lint` — run oxlint');
    expect(after).not.toContain('run ESLint');
    expect(after.startsWith('# My notes')).toBe(true);

    const plan = result.plan;
    if (!plan) {
      throw new Error('expected a plan result');
    }
    const preview = buildPreviewLines(plan).join('\n');
    // The diff legitimately shows the old line as removed, so only assert the
    // new description is present.
    expect(preview).toContain('run oxlint');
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

  it('refreshes every existing managed file, not only AGENTS.md', async () => {
    const projectPath = path.join(tempDir, 'refresh-all');
    await scaffoldSimpleProject(projectPath);
    const project = await loadProjectContext(projectPath);
    const plan = await aiRulesFeature.plan({
      ...project,
      aiTools: ['claude', 'cline'],
    });
    await applyPlan({ projectRoot: projectPath, plan, packageManager: 'npm' });

    const clinerulesPath = path.join(projectPath, '.clinerules/devboiler.md');
    expect(await fs.readFile(clinerulesPath, 'utf-8')).not.toContain(
      'React Router'
    );

    const result = await runAdd({
      projectRoot: projectPath,
      featureId: 'react-router',
      yes: true,
      output: () => undefined,
      installPackages: vi.fn(async () => undefined),
    });

    expect(result.status).toBe('applied');
    const agents = await fs.readFile(path.join(projectPath, AGENTS_PATH), 'utf-8');
    const clinerules = await fs.readFile(clinerulesPath, 'utf-8');
    expect(agents).toContain('React Router');
    expect(clinerules).toContain('React Router');
    expect(clinerules).toContain('createBrowserRouter');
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
    const document = generateAgentsDocument(facts);
    const before = applyManagedBlock(
      null,
      document.managed,
      document.intro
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
    const selectAiTools = vi.fn<(initial: AiTool[]) => Promise<AiTool[]>>(
      async () => ['gemini']
    );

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


// ---------------------------- user file safety ----------------------------

const ALL_TOOL_FILES = [
  'AGENTS.md',
  'CLAUDE.md',
  'GEMINI.md',
  '.github/copilot-instructions.md',
  '.clinerules/devboiler.md',
];

describe('broken managed markers', () => {
  it('recognises every broken layout', () => {
    expect(
      inspectManagedMarkers(`# Mine\n${MANAGED_BEGIN}\nstale\n`)
    ).toMatchObject({ state: 'broken' });
    expect(
      inspectManagedMarkers(`# Mine\nstale\n${MANAGED_END}\n`)
    ).toMatchObject({ state: 'broken' });
    expect(
      inspectManagedMarkers(
        `${MANAGED_BEGIN}\na\n${MANAGED_END}\n${MANAGED_BEGIN}\nb\n${MANAGED_END}\n`
      )
    ).toMatchObject({ state: 'broken' });
    expect(
      inspectManagedMarkers(`${MANAGED_END}\nstale\n${MANAGED_BEGIN}\n`)
    ).toMatchObject({ state: 'broken' });

    expect(inspectManagedMarkers('plain file\n')).toEqual({
      state: 'none',
      reason: null,
    });
    expect(
      inspectManagedMarkers(`${MANAGED_BEGIN}\nbody\n${MANAGED_END}\n`)
    ).toEqual({ state: 'valid', reason: null });
  });

  it('returns the file byte-identical and reports skipped', () => {
    const existing = `# Mine\n\n${MANAGED_BEGIN}\nstale\n`;
    const result = applyManagedBlock(existing, '## Stack\n\n- React');

    expect(result.mode).toBe('skipped');
    expect(result.content).toBe(existing);
    expect(result.reason).toContain('begin marker');
  });

  it('writes the managed block with the file line ending', () => {
    const existing = `# Mine\r\n\r\n${MANAGED_BEGIN}\r\nold\r\n${MANAGED_END}\r\n`;

    const result = applyManagedBlock(existing, '## Stack\n\n- React');

    expect(result.mode).toBe('update');
    expect(result.content.startsWith('# Mine\r\n\r\n')).toBe(true);
    expect(result.content).toContain(
      `${MANAGED_BEGIN}\r\n## Stack\r\n\r\n- React\r\n${MANAGED_END}`
    );
    expect(result.content.replace(/\r\n/g, '')).not.toContain('\n');
  });
});



describe('add ai-rules never rewrites user-written text', () => {
  it('appends the managed block to hand-written files without markers', async () => {
    const projectPath = path.join(tempDir, 'hand-written');
    await scaffoldSimpleProject(projectPath);

    const originals: Record<string, string> = {
      'AGENTS.md': '# Team rules\n\n- Keep PRs small\n',
      'CLAUDE.md': '# Claude notes\n\n- Answer in English\n',
      'GEMINI.md': '# Gemini notes\n\n- Prefer small diffs\n',
      '.github/copilot-instructions.md':
        '# Copilot notes\n\n- Follow AGENTS.md\n',
      '.clinerules/devboiler.md': '# Cline notes\n\n- Rule one\n',
    };
    await writeFixture(projectPath, originals);

    const result = await runAdd({
      projectRoot: projectPath,
      featureId: 'ai-rules',
      aiTools: ['claude', 'gemini', 'copilot', 'cline'],
      yes: true,
      force: true,
      output: () => undefined,
      installPackages: vi.fn(async () => undefined),
    });

    expect(result.status).toBe('applied');
    expect(result.plan?.creates).toHaveLength(0);

    for (const filePath of ALL_TOOL_FILES) {
      const original = originals[filePath] ?? '';
      const after = await fs.readFile(path.join(projectPath, filePath), 'utf-8');

      // Byte-identical prefix: nothing the user wrote was changed.
      expect(after.slice(0, original.length)).toBe(original);
      expect(hasManagedBlock(after)).toBe(true);
    }

    // Intros are only written for files devboiler creates.
    await expect(
      fs.readFile(path.join(projectPath, 'CLAUDE.md'), 'utf-8')
    ).resolves.not.toContain('# Claude Code');

    // A second run is a no-op and leaves every file untouched.
    const second = await runAdd({
      projectRoot: projectPath,
      featureId: 'ai-rules',
      aiTools: ['claude', 'gemini', 'copilot', 'cline'],
      yes: true,
      force: true,
      output: () => undefined,
      installPackages: vi.fn(async () => undefined),
    });
    expect(second.status).toBe('already-present');
  });

  it('replaces only the managed block and keeps text on both sides', async () => {
    const projectPath = path.join(tempDir, 'valid-block');
    await scaffoldSimpleProject(projectPath);
    const existing = `# Mine\n\nHand-written preamble.\n\n${MANAGED_BEGIN}\n## Stack\n\n- stale\n${MANAGED_END}\n\nUser footer that must survive.\n`;
    await fs.writeFile(path.join(projectPath, AGENTS_PATH), existing);

    const result = await runAdd({
      projectRoot: projectPath,
      featureId: 'ai-rules',
      aiTools: ['cursor'],
      yes: true,
      force: true,
      output: () => undefined,
      installPackages: vi.fn(async () => undefined),
    });

    expect(result.status).toBe('applied');
    const after = await fs.readFile(
      path.join(projectPath, AGENTS_PATH),
      'utf-8'
    );
    expect(
      after.startsWith(`# Mine\n\nHand-written preamble.\n\n${MANAGED_BEGIN}`)
    ).toBe(true);
    expect(
      after.endsWith(`${MANAGED_END}\n\nUser footer that must survive.\n`)
    ).toBe(true);
    expect(after).not.toContain('- stale');
    expect(after).toContain('- React 19');

    const planned = result.plan?.modifies.find(
      (file) => file.path === AGENTS_PATH
    );
    expect(planned?.after).toBe(after);
  });

  it.each(ALL_TOOL_FILES)(
    'replaces only the managed block in an existing %s',
    async (filePath) => {
      const projectPath = path.join(tempDir, 'valid-tool');
      await scaffoldSimpleProject(projectPath);
      const existing = `# User start\n\n${MANAGED_BEGIN}\nstale\n${MANAGED_END}\n\nUser end\n`;
      await writeFixture(projectPath, { [filePath]: existing });

      const result = await runAdd({
        projectRoot: projectPath,
        featureId: 'ai-rules',
        aiTools: ['claude', 'gemini', 'copilot', 'cline'],
        yes: true,
        force: true,
        output: () => undefined,
        installPackages: vi.fn(async () => undefined),
      });

      expect(result.status).toBe('applied');
      const after = await fs.readFile(path.join(projectPath, filePath), 'utf-8');
      expect(after.startsWith(`# User start\n\n${MANAGED_BEGIN}`)).toBe(true);
      expect(after.endsWith(`${MANAGED_END}\n\nUser end\n`)).toBe(true);
      expect(after).not.toContain('stale');
    }
  );


  const brokenCases: Array<{ name: string; content: string }> = [
    {
      name: 'a begin marker without an end marker',
      content: `# Mine\n\n${MANAGED_BEGIN}\nstale\n`,
    },
    {
      name: 'an end marker without a begin marker',
      content: `# Mine\n\nstale\n${MANAGED_END}\n`,
    },
    {
      name: 'duplicated managed blocks',
      content: `# Mine\n\n${MANAGED_BEGIN}\nfirst\n${MANAGED_END}\n\n${MANAGED_BEGIN}\nsecond\n${MANAGED_END}\n`,
    },
    {
      name: 'reversed markers',
      content: `# Mine\n\n${MANAGED_END}\nstale\n${MANAGED_BEGIN}\n`,
    },
  ];

  it.each(brokenCases)(
    'skips a file with $name and warns instead of rewriting it',
    async ({ content }) => {
      const projectPath = path.join(tempDir, 'broken');
      await scaffoldSimpleProject(projectPath);
      await fs.writeFile(path.join(projectPath, AGENTS_PATH), content);

      const output: string[] = [];
      const result = await runAdd({
        projectRoot: projectPath,
        featureId: 'ai-rules',
        aiTools: ['cursor'],
        yes: true,
        force: true,
        output: (line) => output.push(line),
        installPackages: vi.fn(async () => undefined),
      });

      await expect(
        fs.readFile(path.join(projectPath, AGENTS_PATH), 'utf-8')
      ).resolves.toBe(content);
      expect(
        result.plan?.modifies.some((file) => file.path === AGENTS_PATH)
      ).toBe(false);
      expect(result.plan?.notes.join('\n')).toContain('Warning: AGENTS.md');
      expect(output.join('\n')).toContain('markers are broken');
      expect(output.join('\n')).toContain('Nothing was written');
      expect(result.status).toBe('skipped');
      expect(result.exitCode).toBe(1);
    }
  );

  it('keeps dry-run successful even when every target would be skipped', async () => {
    const projectPath = path.join(tempDir, 'broken-dry-run');
    await scaffoldSimpleProject(projectPath);
    const broken = `# Mine\n\n${MANAGED_BEGIN}\nstale\n`;
    await fs.writeFile(path.join(projectPath, AGENTS_PATH), broken);

    const output: string[] = [];
    const result = await runAdd({
      projectRoot: projectPath,
      featureId: 'ai-rules',
      aiTools: ['cursor'],
      dryRun: true,
      yes: true,
      force: true,
      output: (line) => output.push(line),
      installPackages: vi.fn(async () => undefined),
    });

    expect(result.status).toBe('dry-run');
    expect(result.exitCode).toBe(0);
    expect(output.join('\n')).toContain('Dry run');
    expect(output.join('\n')).toContain('markers are broken');
    await expect(
      fs.readFile(path.join(projectPath, AGENTS_PATH), 'utf-8')
    ).resolves.toBe(broken);
  });

  it('writes the other tool files and keeps exit 0 when only AGENTS.md is skipped', async () => {
    const projectPath = path.join(tempDir, 'partial-skip');
    await scaffoldSimpleProject(projectPath);
    const broken = `# Mine\n\n${MANAGED_BEGIN}\nstale\n`;
    await fs.writeFile(path.join(projectPath, AGENTS_PATH), broken);

    const output: string[] = [];
    const result = await runAdd({
      projectRoot: projectPath,
      featureId: 'ai-rules',
      aiTools: ['claude'],
      yes: true,
      force: true,
      output: (line) => output.push(line),
      installPackages: vi.fn(async () => undefined),
    });

    expect(result.status).toBe('applied');
    expect(result.exitCode).toBe(0);
    expect(result.plan?.skipped).toEqual([
      { path: AGENTS_PATH, reason: expect.stringContaining('begin marker') },
    ]);
    expect(output.join('\n')).toContain('Warning: AGENTS.md');
    expect(output.join('\n')).toContain('CLAUDE.md');
    await expect(
      fs.readFile(path.join(projectPath, AGENTS_PATH), 'utf-8')
    ).resolves.toBe(broken);
    await expect(
      fs.pathExists(path.join(projectPath, 'CLAUDE.md'))
    ).resolves.toBe(true);
  });

  it('still writes the other tool files when AGENTS.md is broken', async () => {
    const projectPath = path.join(tempDir, 'broken-agents');
    await scaffoldSimpleProject(projectPath);
    const broken = `# Mine\n\n${MANAGED_BEGIN}\nstale\n`;
    await fs.writeFile(path.join(projectPath, AGENTS_PATH), broken);

    const result = await runAdd({
      projectRoot: projectPath,
      featureId: 'ai-rules',
      aiTools: ['claude'],
      yes: true,
      force: true,
      output: () => undefined,
      installPackages: vi.fn(async () => undefined),
    });

    expect(result.status).toBe('applied');
    await expect(
      fs.readFile(path.join(projectPath, AGENTS_PATH), 'utf-8')
    ).resolves.toBe(broken);
    await expect(
      fs.pathExists(path.join(projectPath, 'CLAUDE.md'))
    ).resolves.toBe(true);
  });

  it('does not refresh a broken AGENTS.md after add zustand, and warns', async () => {
    const projectPath = path.join(tempDir, 'broken-refresh');
    await scaffoldSimpleProject(projectPath);
    const broken = `# Mine\n\n${MANAGED_BEGIN}\nstale\n`;
    await fs.writeFile(path.join(projectPath, AGENTS_PATH), broken);

    const output: string[] = [];
    const result = await runAdd({
      projectRoot: projectPath,
      featureId: 'zustand',
      yes: true,
      force: true,
      output: (line) => output.push(line),
      installPackages: vi.fn(async () => undefined),
    });

    expect(result.status).toBe('applied');
    await expect(
      fs.readFile(path.join(projectPath, AGENTS_PATH), 'utf-8')
    ).resolves.toBe(broken);
    expect(result.plan?.skipped?.map((entry) => entry.path)).toEqual([
      AGENTS_PATH,
    ]);
    expect(result.plan?.notes.join('\n')).toContain('was not refreshed');
    expect(output.join('\n')).toContain('markers are broken');
  });


  it('keeps CRLF user text byte-identical and writes a CRLF block', async () => {
    const projectPath = path.join(tempDir, 'crlf');
    await scaffoldSimpleProject(projectPath);
    const original = '# Notes\r\n\r\n- Keep this line\r\n';
    await fs.writeFile(path.join(projectPath, AGENTS_PATH), original);

    const result = await runAdd({
      projectRoot: projectPath,
      featureId: 'ai-rules',
      aiTools: ['cursor'],
      yes: true,
      force: true,
      output: () => undefined,
      installPackages: vi.fn(async () => undefined),
    });
    expect(result.status).toBe('applied');

    const appended = await fs.readFile(
      path.join(projectPath, AGENTS_PATH),
      'utf-8'
    );
    expect(appended.startsWith(original)).toBe(true);
    expect(appended).toContain(`${MANAGED_BEGIN}\r\n`);
    expect(appended).toContain(`\r\n${MANAGED_END}`);
    expect(appended.replace(/\r\n/g, '')).not.toContain('\n');

    // Refreshing an existing CRLF block keeps both sides and the line ending.
    const blockStart = appended.indexOf(MANAGED_BEGIN);
    const head = appended.slice(0, blockStart);
    const tail = appended.slice(
      appended.indexOf(MANAGED_END) + MANAGED_END.length
    );
    const second = await runAdd({
      projectRoot: projectPath,
      featureId: 'ai-rules',
      aiTools: ['cursor'],
      yes: true,
      force: true,
      output: () => undefined,
      installPackages: vi.fn(async () => undefined),
    });
    expect(second.status).toBe('already-present');
    const after = await fs.readFile(path.join(projectPath, AGENTS_PATH), 'utf-8');
    expect(after.startsWith(head)).toBe(true);
    expect(after.endsWith(tail)).toBe(true);
  });

  it('previews exactly what --yes writes', async () => {
    const projectPath = path.join(tempDir, 'preview-match');
    await scaffoldSimpleProject(projectPath);
    const original = '# Hands off\n\n- mine\n';
    await fs.writeFile(path.join(projectPath, AGENTS_PATH), original);

    const dryOutput: string[] = [];
    const dry = await runAdd({
      projectRoot: projectPath,
      featureId: 'ai-rules',
      aiTools: ['claude'],
      dryRun: true,
      yes: true,
      force: true,
      output: (line) => dryOutput.push(line),
      installPackages: vi.fn(async () => undefined),
    });

    const planned = dry.plan?.modifies.find(
      (file) => file.path === AGENTS_PATH
    );
    expect(planned).toBeDefined();
    if (!planned) {
      throw new Error('expected an AGENTS.md modification');
    }

    // The preview shows the diff computed from the exact before/after pair...
    const diff = renderUnifiedDiff(AGENTS_PATH, planned.before, planned.after);
    expect(diff).not.toBe('');
    expect(dryOutput.join('\n')).toContain(diff);

    // ...and applying writes exactly that "after" content.
    await runAdd({
      projectRoot: projectPath,
      featureId: 'ai-rules',
      aiTools: ['claude'],
      yes: true,
      force: true,
      output: () => undefined,
      installPackages: vi.fn(async () => undefined),
    });
    const written = await fs.readFile(
      path.join(projectPath, AGENTS_PATH),
      'utf-8'
    );
    expect(written).toBe(planned.after);
    expect(written.startsWith(original)).toBe(true);
  });

  it('honours --force without ever replacing user text', async () => {
    const projectPath = path.join(tempDir, 'force');
    await scaffoldSimpleProject(projectPath);
    const original = '# Force me not to lose this\n';
    await fs.writeFile(path.join(projectPath, AGENTS_PATH), original);

    const result = await runAdd({
      projectRoot: projectPath,
      featureId: 'ai-rules',
      aiTools: ['cursor'],
      yes: true,
      force: true,
      output: () => undefined,
      installPackages: vi.fn(async () => undefined),
    });

    expect(result.status).toBe('applied');
    const after = await fs.readFile(
      path.join(projectPath, AGENTS_PATH),
      'utf-8'
    );
    expect(after.startsWith(original)).toBe(true);
  });
});
