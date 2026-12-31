import prompts from 'prompts';
import chalk from 'chalk';
import { logger } from '../utils/index.js';
import {
  FEATURES,
  getFeature,
  loadProjectContext,
  isViteReactProject,
  isGitRepository,
  countUncommittedChanges,
  renderUnifiedDiff,
  applyPlan,
  FileTransaction,
} from './index.js';
import {
  AI_TOOL_IDS,
  DEFAULT_AI_TOOLS,
  createProjectSnapshot,
  mergePlans,
  planAgentsRefresh,
} from '../services/aiRules.js';
import type { FeaturePlan } from './types.js';
import type { PackageInstaller, PackageRecorder } from './apply.js';
import type { AiTool, PackageManager } from '../types/index.js';

export type AddStatus =
  | 'applied'
  | 'dry-run'
  | 'already-present'
  | 'skipped'
  | 'aborted'
  | 'invalid-project'
  | 'unknown-feature';

export interface RunAddOptions {
  projectRoot: string;
  featureId: string;
  packageManager?: PackageManager;
  skipInstall?: boolean;
  dryRun?: boolean;
  yes?: boolean;
  force?: boolean;
  /** Line sink; defaults to console.log. */
  output?: (line: string) => void;
  /** Confirmation hook; defaults to an interactive y/N prompt. */
  confirm?: (message: string, initial: boolean) => Promise<boolean>;
  /** Tests can inject install/record behavior. */
  installPackages?: PackageInstaller;
  recordPackages?: PackageRecorder;
  /** AI tools for the ai-rules feature (headless runs default to claude). */
  aiTools?: AiTool[];
  /** Tests can inject the tool multi-select; defaults to an interactive prompt. */
  selectAiTools?: (initial: AiTool[]) => Promise<AiTool[]>;
  /** Pass an existing transaction so interrupts can roll back. */
  transaction?: FileTransaction;
}

export interface RunAddResult {
  status: AddStatus;
  exitCode: number;
  plan?: FeaturePlan;
}

/**
 * Feature list shown when the feature argument is missing or unknown.
 */
export function buildFeatureListLines(): string[] {
  const lines = ['Available features:', ''];
  for (const feature of FEATURES) {
    lines.push(`  ${chalk.cyan(feature.id.padEnd(16))}${feature.summary}`);
  }
  lines.push('', 'Usage: devboiler add <feature> [--dry-run] [--yes]');
  return lines;
}

/**
 * Human-readable preview: packages, files to create, and a diff per file to
 * modify, followed by manual steps the CLI cannot perform safely.
 */
export function buildPreviewLines(plan: FeaturePlan): string[] {
  const lines: string[] = [];

  lines.push(chalk.bold(`Feature: ${plan.label}`), '');

  if (plan.packages.length === 0) {
    lines.push(chalk.dim('No packages to install.'));
  } else {
    lines.push('Packages to install:');
    const runtime = plan.packages.filter((pkg) => !pkg.dev);
    const dev = plan.packages.filter((pkg) => pkg.dev);
    if (runtime.length > 0) {
      lines.push(chalk.dim('  dependencies:'));
      for (const pkg of runtime) {
        lines.push(`    ${pkg.name}`);
      }
    }
    if (dev.length > 0) {
      lines.push(chalk.dim('  devDependencies:'));
      for (const pkg of dev) {
        lines.push(`    ${pkg.name}`);
      }
    }
  }
  lines.push('');

  if (plan.creates.length > 0) {
    lines.push('Files to create:');
    for (const file of plan.creates) {
      lines.push(`  ${chalk.green('+')} ${file.path}`);
    }
  } else {
    lines.push(chalk.dim('No files to create.'));
  }
  lines.push('');

  if (plan.modifies.length > 0) {
    lines.push('Files to modify:');
    for (const file of plan.modifies) {
      lines.push(`  ${chalk.yellow('~')} ${file.path}`);
    }
    lines.push('');
    for (const file of plan.modifies) {
      const diff = renderUnifiedDiff(file.path, file.before, file.after);
      if (diff) {
        lines.push(diff, '');
      }
    }
  } else {
    lines.push(chalk.dim('No files to modify.'), '');
  }

  if (plan.notes.length > 0) {
    lines.push(chalk.bold('Manual steps / notes:'));
    for (const note of plan.notes) {
      lines.push(`  ${note}`);
    }
    lines.push('');
  }

  return lines;
}

async function defaultConfirm(
  message: string,
  initial: boolean
): Promise<boolean> {
  const { proceed } = await prompts(
    { type: 'confirm', name: 'proceed', message, initial },
    {
      onCancel: () => {
        throw new Error('Cancelled');
      },
    }
  );
  return Boolean(proceed);
}

/**
 * Multi-select shown by `devboiler add ai-rules` when --tools was not passed.
 * AGENTS.md is always generated, so the prompt only picks the extra files.
 */
async function promptAiTools(initial: AiTool[]): Promise<AiTool[]> {
  const { tools } = await prompts(
    {
      type: 'multiselect',
      name: 'tools',
      message:
        'Which tools should get instruction files? (AGENTS.md is always generated)',
      choices: AI_TOOL_IDS.map((id) => ({
        title:
          id === 'cursor' ? 'cursor (reads AGENTS.md, no extra file)' : id,
        value: id,
        selected: initial.includes(id),
      })),
      min: 1,
      instructions: false,
    },
    {
      onCancel: () => {
        throw new Error('Cancelled');
      },
    }
  );

  const selected = Array.isArray(tools) ? (tools as AiTool[]) : [];
  return selected.length > 0 ? selected : initial;
}

/**
 * Plan and (unless dry-run / declined) apply a single feature.
 * Contains no process.exit calls so it can be exercised directly in tests.
 */
export async function runAdd(options: RunAddOptions): Promise<RunAddResult> {
  const output = options.output ?? ((line: string) => logger.log(line));
  const confirm = options.confirm ?? defaultConfirm;

  const feature = getFeature(options.featureId);
  if (!feature) {
    for (const line of buildFeatureListLines()) {
      output(line);
    }
    return { status: 'unknown-feature', exitCode: 1 };
  }

  let project;
  try {
    project = await loadProjectContext(options.projectRoot, {
      packageManager: options.packageManager,
      skipInstall: options.skipInstall,
    });
  } catch {
    output(
      chalk.red('Run this inside a Vite + React project (no package.json found).')
    );
    return { status: 'invalid-project', exitCode: 1 };
  }

  if (!isViteReactProject(project.packageJson)) {
    output(
      chalk.red(
        'Run this inside a Vite + React project (package.json must list react and vite).'
      )
    );
    return { status: 'invalid-project', exitCode: 1 };
  }

  // AI rules need a tool selection: --tools wins, --yes falls back to the
  // defaults, and anything else shows the multi-select before planning.
  if (feature.id === 'ai-rules') {
    let aiTools: AiTool[] | undefined =
      options.aiTools && options.aiTools.length > 0
        ? options.aiTools
        : undefined;
    if (!aiTools) {
      aiTools = options.yes
        ? DEFAULT_AI_TOOLS
        : await (options.selectAiTools ?? promptAiTools)(DEFAULT_AI_TOOLS);
    }
    project = { ...project, aiTools };
  }

  // Git safety: warn (and ask) before touching a dirty work tree.
  if (isGitRepository(options.projectRoot)) {
    const changes = countUncommittedChanges(options.projectRoot);
    if (changes !== null && changes > 0) {
      output(
        chalk.yellow(
          `Warning: this repository has ${changes} uncommitted change${changes === 1 ? '' : 's'}.`
        )
      );
      if (!options.force && !options.yes) {
        const proceed = await confirm(
          'Continue and modify the project anyway?',
          false
        );
        if (!proceed) {
          output('Cancelled. No changes were made.');
          return { status: 'aborted', exitCode: 0 };
        }
      }
    }
  } else {
    output(
      chalk.yellow(
        'Warning: this folder is not a git repository, so these changes cannot be undone with git.'
      )
    );
  }

  const presence = await feature.detect(project);
  if (presence.present) {
    output(
      chalk.green(
        `${feature.label} is already present (${presence.detail}). Nothing to do.`
      )
    );
    return { status: 'already-present', exitCode: 0 };
  }

  let plan = await feature.plan(project);

  // Auto-refresh: when AGENTS.md already carries a devboiler managed block,
  // regenerate it for the feature being added. The refresh is merged into this
  // same plan, so it appears in this preview and is applied (and rolled back)
  // together with the feature.
  if (feature.id !== 'ai-rules') {
    const snapshot = await createProjectSnapshot(
      options.projectRoot,
      project.packageManager
    );
    const refresh = await planAgentsRefresh(snapshot, plan);
    if (refresh) {
      plan = mergePlans(plan, refresh);
    }
  }

  output('');
  for (const line of buildPreviewLines(plan)) {
    output(line);
  }

  // A dry run only previews, even when every target would be skipped, so it
  // stays a successful command.
  if (options.dryRun) {
    output(chalk.cyan('Dry run: nothing was written and nothing was installed.'));
    return { status: 'dry-run', exitCode: 0, plan };
  }

  // Nothing to create, modify, or install: a real run that skipped every
  // target because of broken devboiler markers is a failure the caller must see.
  if (plan.creates.length + plan.modifies.length + plan.packages.length === 0) {
    const skipped = plan.skipped ?? [];
    if (skipped.length > 0) {
      const paths = skipped.map((entry) => entry.path).join(', ');
      output(
        chalk.red(
          `Nothing was written: ${paths} skipped because its devboiler markers are broken.`
        )
      );
      output(
        chalk.dim(
          'Fix or remove the broken markers, then run this command again. No user text was changed.'
        )
      );
      return { status: 'skipped', exitCode: 1, plan };
    }

    output(
      chalk.yellow(
        'Nothing was written. The devboiler-managed files were left untouched.'
      )
    );
    return { status: 'already-present', exitCode: 0, plan };
  }

  if (!options.yes) {
    const proceed = await confirm('Apply these changes?', false);
    if (!proceed) {
      output('Cancelled. No changes were made.');
      return { status: 'aborted', exitCode: 0, plan };
    }
  }

  await applyPlan({
    projectRoot: options.projectRoot,
    plan,
    packageManager: project.packageManager,
    skipInstall: project.skipInstall,
    transaction:
      options.transaction ?? new FileTransaction(options.projectRoot),
    installPackages: options.installPackages,
    recordPackages: options.recordPackages,
  });

  output('');
  output(chalk.green(`${plan.label} added successfully.`));
  if (plan.notes.length > 0) {
    output('');
    output(chalk.bold('Next steps:'));
    for (const note of plan.notes) {
      output(`  ${note}`);
    }
  }

  return { status: 'applied', exitCode: 0, plan };
}
