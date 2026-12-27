import type { Command } from 'commander';
import prompts from 'prompts';
import * as fs from 'fs-extra';
import * as path from 'path';
import chalk from 'chalk';
import { ZodError } from 'zod';
import { logger, killAllChildProcesses } from '../utils/index.js';
import {
  ViteService,
  FeatureService,
  PackageManagerService,
  resolveCreateViteVersion,
} from '../services/index.js';
import {
  createOptionsSchema,
  packageManagerSchema,
  validateProjectName,
} from '../schemas/index.js';
import {
  AI_TOOL_IDS,
  DEFAULT_AI_TOOLS,
  parseAiTools,
  writeAiRulesFiles,
} from '../features/index.js';
import type {
  AiTool,
  FeatureFlags,
  PackageManager,
  ProjectConfig,
} from '../types/index.js';

/**
 * Prompt for a project name, validated against the schema as you type
 */
async function promptProjectName(): Promise<string> {
  const { name } = await prompts(
    {
      type: 'text',
      name: 'name',
      message: 'Project name:',
      initial: 'my-react-app',
      validate: (value: string): string | boolean => {
        const validation = validateProjectName(value);
        return validation.valid
          ? true
          : validation.error || 'Invalid project name';
      },
    },
    {
      onCancel: () => {
        logger.error('Project creation cancelled');
        process.exit(1);
      },
    }
  );

  return name;
}

/**
 * Prompt for the package manager to install dependencies with
 */
async function promptPackageManager(): Promise<PackageManager> {
  const { packageManager } = await prompts(
    {
      type: 'select',
      name: 'packageManager',
      message: 'Package manager:',
      choices: [
        { title: 'npm', value: 'npm' },
        { title: 'pnpm', value: 'pnpm' },
        { title: 'yarn', value: 'yarn' },
      ],
      initial: 0,
    },
    {
      onCancel: () => {
        logger.error('Project creation cancelled');
        process.exit(1);
      },
    }
  );

  return packageManager as PackageManager;
}

/**
 * Prompt for the optional feature toggles, plus the AI rules question when the
 * --ai flag was not supplied. The tool multi-select only appears when the user
 * answers yes to the AI question.
 */
async function promptFeatures(askAiRules: boolean): Promise<{
  features: FeatureFlags;
  aiTools: AiTool[] | null;
}> {
  const questions: prompts.PromptObject[] = [
    {
      type: 'confirm',
      name: 'addTailwind',
      message: 'Add Tailwind CSS?',
      initial: false,
    },
    {
      type: 'confirm',
      name: 'addZustand',
      message: 'Add Zustand (state management)?',
      initial: false,
    },
    {
      type: 'confirm',
      name: 'addReactRouter',
      message: 'Add React Router?',
      initial: false,
    },
    {
      type: 'confirm',
      name: 'addEslintPrettier',
      message: 'Add ESLint & Prettier?',
      initial: false,
    },
  ];

  if (askAiRules) {
    questions.push({
      type: 'confirm',
      name: 'addAiRules',
      message: 'Generate AI assistant rules?',
      initial: false,
    });
    questions.push({
      type: (prev): 'multiselect' | null =>
        prev ? 'multiselect' : null,
      name: 'aiTools',
      message:
        'Which tools should get instruction files? (AGENTS.md is always generated)',
      choices: AI_TOOL_IDS.map((id) => ({
        title: id === 'cursor' ? 'cursor (reads AGENTS.md)' : id,
        value: id,
        selected: DEFAULT_AI_TOOLS.includes(id),
      })),
      min: 1,
      instructions: false,
    });
  }

  const answers = await prompts(questions, {
    onCancel: () => {
      logger.error('Project creation cancelled');
      process.exit(1);
    },
  });

  const selectedTools = Array.isArray(answers.aiTools)
    ? (answers.aiTools as AiTool[])
    : [];

  return {
    features: {
      addTailwind: Boolean(answers.addTailwind),
      addZustand: Boolean(answers.addZustand),
      addReactRouter: Boolean(answers.addReactRouter),
      addEslintPrettier: Boolean(answers.addEslintPrettier),
    },
    aiTools: selectedTools.length > 0 ? selectedTools : null,
  };
}

/**
 * Display configuration summary before starting
 */
function displaySummary(config: ProjectConfig): void {
  logger.header('Project');
  console.log(`  ${chalk.bold(config.name)}`);
  console.log(`  ${chalk.dim(config.packageManager)}  ·  ${chalk.cyan('React + Vite + TypeScript')}`);
  
  const features = [];
  if (config.addTailwind) {
    features.push('Tailwind');
  }
  if (config.addZustand) {
    features.push('Zustand');
  }
  if (config.addReactRouter) {
    features.push('React Router');
  }
  if (config.addEslintPrettier) {
    features.push('ESLint & Prettier');
  }
  
  if (features.length > 0) {
    console.log(`  ${chalk.dim(features.join(', '))}`);
  }

  if (config.aiTools && config.aiTools.length > 0) {
    console.log(`  ${chalk.dim(`AI rules: AGENTS.md + ${config.aiTools.join(', ')}`)}`);
  }
  
  console.log('');
}

/**
 * Display success message with next steps
 */
function displaySuccess(config: ProjectConfig): void {
  console.log('');
  logger.header(`Project: ${config.name}`);
  
  console.log(`  Location  ${chalk.dim(path.resolve(config.name))}`);
  console.log('');
  console.log(`  Next steps:`);
  console.log('');
  logger.command(`  cd ${config.name}`);
  if (config.skipInstall) {
    logger.command(`  ${config.packageManager} install`);
  }
  logger.command(`  ${config.packageManager} run dev`);
  console.log('');

  if (config.addTailwind || config.addZustand || config.addReactRouter || config.addEslintPrettier) {
    console.log(`  Resources`);
    
    if (config.addTailwind) {
      logger.link('  https://tailwindcss.com/docs');
    }
    
    if (config.addZustand) {
      logger.link('  https://zustand-demo.pmnd.rs');
    }
    
    if (config.addReactRouter) {
      logger.link('  https://reactrouter.com');
    }
    
    if (config.addEslintPrettier) {
      console.log('');
      logger.command(`  ${config.packageManager} run lint`);
      logger.command(`  ${config.packageManager} run format`);
    }
  }

  if (config.aiTools && config.aiTools.length > 0) {
    console.log('');
    console.log(
      `  AI instructions: ${chalk.dim(
        `AGENTS.md${
          config.aiTools.includes('cursor') ? ' (Cursor reads this file)' : ''
        }`
      )}`
    );
  }
  
  console.log('');
}

/**
 * Display a crisp ASCII banner at the top of the create workflow
 */
function displayBanner(): void {
  logger.log('');
  logger.log(`  ${chalk.bold('╔══════════════════════════════════╗')}`);
  logger.log(`  ${chalk.bold('║')}          ${chalk.cyan('DEVBOILER')}           ${chalk.bold('║')}`);
  logger.log(`  ${chalk.bold('║')}  React + Vite + TypeScript Stack  ${chalk.bold('║')}`);
  logger.log(`  ${chalk.bold('╚══════════════════════════════════╝')}`);
  logger.log('');
}

/**
 * Remove a directory, retrying briefly: on Windows files can remain locked
 * for a few hundred milliseconds after child processes are killed.
 */
async function removeDirectory(targetPath: string, attempts = 5): Promise<void> {
  let lastError: unknown;

  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      await fs.remove(targetPath);
      return;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }

  throw lastError;
}

/**
 * Create command implementation
 * Orchestrates the entire project generation workflow
 */
export function createCommand(program: Command): void {
  program
    .command('create')
    .argument('[name]', 'project name')
    .option(
      '-p, --package-manager <manager>',
      'package manager (npm, pnpm, yarn)'
    )
    .option('--skip-install', 'skip installing dependencies')
    .option(
      '-y, --yes',
      'skip all prompts: npm (or -p) is used and no features are added unless --add-* / --ai flags are set'
    )
    .option('--add-tailwind', 'add Tailwind CSS')
    .option('--add-zustand', 'add Zustand')
    .option('--add-react-router', 'add React Router')
    .option('--add-eslint-prettier', 'add ESLint & Prettier')
    .option(
      '--ai [tools]',
      'generate AI assistant rules: AGENTS.md plus tool files (claude, gemini, copilot, cline, cursor, all; claude when omitted)'
    )
    .description(
      'Scaffold a React + Vite + TypeScript project with optional features'
    )
    .action(async (name?: string, options?: Record<string, unknown>) => {
      let projectPath: string | undefined;
      // Set to true as soon as an interrupt signal is handled; the catch
      // block must then stand down because the interrupt handler owns
      // the cleanup and the exit code (130).
      let interrupted = false;

      try {
        displayBanner();

        // Options are registered without defaults, so a truthy value below
        // means the flag was explicitly passed on the command line.
        const flagPackageManager =
          typeof options?.packageManager === 'string'
            ? options.packageManager
            : undefined;
        const skipInstall = options?.skipInstall === true;
        const yes = options?.yes === true;
        const answeredFeatures: FeatureFlags = {
          addTailwind: options?.addTailwind === true,
          addZustand: options?.addZustand === true,
          addReactRouter: options?.addReactRouter === true,
          addEslintPrettier: options?.addEslintPrettier === true,
        };
        const anyFeatureFlagSpecified = Object.values(answeredFeatures).some(
          (answered) => answered
        );

        // --ai alone means the default tools; a value picks specific tools.
        // When the flag is absent, interactive runs ask a single question and
        // --yes runs generate no AI files (existing defaults stay untouched).
        const aiFlag = options?.ai;
        const aiFlagSpecified = aiFlag !== undefined && aiFlag !== false;
        let aiTools: AiTool[] | null = null;
        if (typeof aiFlag === 'string') {
          aiTools = parseAiTools(aiFlag);
        } else if (aiFlag === true) {
          aiTools = [...DEFAULT_AI_TOOLS];
        }

        // Fail fast on an invalid DEVBOILER_CREATE_VITE selector (it must be a
        // plain version or a dist-tag) before any prompt is shown.
        resolveCreateViteVersion();

        // Fail fast on an invalid package manager before prompting
        if (flagPackageManager) {
          packageManagerSchema.parse(flagPackageManager);
        }

        // Project name — prompt only when not provided via CLI. In --yes
        // mode there are no prompts, so a missing name is a hard error.
        let projectName = name;
        if (!projectName) {
          if (yes) {
            logger.error(
              '--yes skips all prompts, so a project name is required: devboiler create <name> --yes'
            );
            process.exit(1);
          }
          projectName = await promptProjectName();
        } else {
          const validation = validateProjectName(projectName);
          if (!validation.valid) {
            logger.error(validation.error || 'Invalid project name');
            process.exit(1);
          }
        }

        // Package manager — the CLI flag applies in every mode. Any headless
        // mode (--yes or an --add-* flag) defaults to npm instead of
        // prompting; the prompt only runs in fully interactive runs.
        const packageManager: PackageManager = flagPackageManager
          ? (flagPackageManager as PackageManager)
          : yes || anyFeatureFlagSpecified
            ? 'npm'
            : await promptPackageManager();

        // Features — any headless mode (--yes or an --add-* flag) uses the
        // passed flags directly (unspecified features default to false);
        // otherwise prompt for each toggle. The AI rules question is part of
        // that prompt unless --ai was given.
        let features: FeatureFlags;
        if (yes || anyFeatureFlagSpecified) {
          features = answeredFeatures;
        } else {
          const prompted = await promptFeatures(!aiFlagSpecified);
          features = prompted.features;
          if (!aiFlagSpecified) {
            aiTools = prompted.aiTools;
          }
        }

        // Final validation through the Zod schema (name + package manager)
        const parsedOptions = createOptionsSchema.parse({
          name: projectName,
          packageManager,
          skipInstall,
          ...features,
        });

        const config: ProjectConfig = {
          ...parsedOptions,
          aiTools,
        };

        // Check if directory already exists
        projectPath = path.resolve(config.name);
        if (await fs.pathExists(projectPath)) {
          logger.error(`Directory "${config.name}" already exists`);
          process.exit(1);
        }

        // From this point on, the run owns the target directory: interrupt
        // signals (Ctrl+C / SIGTERM) must tear down any spawned child
        // processes and remove the partially created project instead of
        // leaving a half-configured workspace behind.
        const handleInterrupt = async (signal: NodeJS.Signals): Promise<void> => {
          if (interrupted) {
            // A second interrupt during cleanup exits immediately
            process.exit(130);
          }
          interrupted = true;

          killAllChildProcesses();

          logger.log('');
          logger.error(`Received ${signal} — project creation cancelled`);

          if (projectPath && (await fs.pathExists(projectPath))) {
            try {
              await removeDirectory(projectPath);
              logger.info(`Removed partially created directory "${config.name}"`);
            } catch {
              logger.warning(
                `Could not fully remove "${config.name}" — delete the directory manually`
              );
            }
          }

          process.exit(130);
        };
        const onInterrupt = (signal: NodeJS.Signals): void => {
          void handleInterrupt(signal);
        };
        process.on('SIGINT', onInterrupt);
        process.on('SIGTERM', onInterrupt);

        // Display configuration summary
        displaySummary(config);

        // Progress steps — the optional "Adding features" and "Installing
        // dependencies" steps are skipped (and the totals renumbered) when
        // they do not apply to the chosen configuration.
        const hasFeatures =
          config.addTailwind ||
          config.addZustand ||
          config.addReactRouter ||
          config.addEslintPrettier;
        const hasAiRules = config.aiTools !== null && config.aiTools.length > 0;
        const totalSteps =
          2 +
          (hasFeatures ? 1 : 0) +
          (config.skipInstall ? 0 : 1) +
          (hasAiRules ? 1 : 0);
        let stepNumber = 0;
        const advanceStep = (): number => {
          stepNumber += 1;
          return stepNumber;
        };

        // Step 1: Scaffold the base Vite project
        logger.step(advanceStep(), totalSteps, 'Scaffolding React + Vite + TypeScript project');
        const viteService = new ViteService(config.packageManager);
        await viteService.scaffold(config.name, {
          eslint: config.addEslintPrettier,
        });
        logger.success('Scaffolded');

        // Step 2: Clean up base template and configure path aliases
        logger.step(advanceStep(), totalSteps, 'Configuring project');
        const featureService = new FeatureService(
          projectPath,
          config.packageManager,
          config.name,
          config.skipInstall
        );
        await featureService.cleanupBaseTemplate();
        await featureService.configurePathAliases();
        await featureService.enableStrictMode();
        logger.success('Configured');

        // Step 3: Add requested features
        // (the step line is printed only when at least one feature is on)
        if (hasFeatures) {
          logger.step(advanceStep(), totalSteps, 'Adding features');
        }
        
        if (config.addTailwind) {
          await featureService.addTailwind();
        }

        if (config.addZustand) {
          await featureService.addZustand();
        }

        if (config.addReactRouter) {
          // If both Zustand and React Router are selected, use composable layout
          if (config.addZustand) {
            await featureService.addReactRouterWithZustand(config);
          } else {
            await featureService.addReactRouter(config);
          }
        }

        if (config.addEslintPrettier) {
          await featureService.addEslintPrettier();
        }

        // Final step: Install dependencies (if not skipped)
        if (!config.skipInstall) {
          logger.step(advanceStep(), totalSteps, 'Installing dependencies');
          const packageManagerService = new PackageManagerService(config.packageManager);
          await packageManagerService.install(projectPath);
          logger.success('Dependencies installed');
        } else {
          logger.info('Skipping dependency installation (--skip-install)');
        }

        // Last step: describe the finished project to AI assistants. Running
        // after install/feature setup means AGENTS.md reflects the real stack,
        // scripts, and files rather than the pre-feature template.
        if (hasAiRules && config.aiTools) {
          logger.step(advanceStep(), totalSteps, 'Generating AI assistant rules');
          const aiResult = await writeAiRulesFiles(
            projectPath,
            config.aiTools,
            config.packageManager
          );
          logger.success(`Generated ${aiResult.paths.join(', ')}`);
          for (const note of aiResult.notes) {
            logger.info(note);
          }
        }

        // Display success message
        displaySuccess(config);

      } catch (error) {
        // When a Ctrl+C / SIGTERM is being handled, the child processes die
        // with a signal exit code that surfaces here as an ordinary error.
        // The interrupt handler owns the directory cleanup and exits with
        // code 130 — do not turn the interrupt into a failed run.
        if (interrupted) {
          return;
        }

        // Atomic rollback: remove the partially created project directory
        if (projectPath && (await fs.pathExists(projectPath))) {
          await fs.remove(projectPath);
        }

        if (error instanceof ZodError) {
          // Print readable validation messages instead of raw Zod JSON
          const details = error.issues
            .map((issue) => issue.message)
            .join('; ');
          logger.error('Project creation failed — invalid configuration');
          logger.error(details || 'Please review your options and try again');
        } else {
          // Professional error output with descriptive messaging
          const errorMessage =
            error instanceof Error
              ? error.message
              : 'An unexpected error occurred';

          logger.error('Project creation failed — rolling back changes');
          logger.error(errorMessage);
          logger.info(
            'No files were left behind. Please check your configuration and try again.'
          );
        }

        process.exit(1);
      }
    });
}