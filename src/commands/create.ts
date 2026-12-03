import type { Command } from 'commander';
import prompts from 'prompts';
import * as fs from 'fs-extra';
import * as path from 'path';
import chalk from 'chalk';
import { ZodError } from 'zod';
import { logger, createSpinner } from '../utils/index.js';
import {
  ViteService,
  FeatureService,
  PackageManagerService,
} from '../services/index.js';
import {
  createOptionsSchema,
  packageManagerSchema,
  validateProjectName,
} from '../schemas/index.js';
import type {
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
 * Prompt for the optional feature toggles
 */
async function promptFeatures(): Promise<FeatureFlags> {
  const answers = await prompts(
    [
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
    ],
    {
      onCancel: () => {
        logger.error('Project creation cancelled');
        process.exit(1);
      },
    }
  );

  return {
    addTailwind: Boolean(answers.addTailwind),
    addZustand: Boolean(answers.addZustand),
    addReactRouter: Boolean(answers.addReactRouter),
    addEslintPrettier: Boolean(answers.addEslintPrettier),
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
    .option('--add-tailwind', 'add Tailwind CSS')
    .option('--add-zustand', 'add Zustand')
    .option('--add-react-router', 'add React Router')
    .option('--add-eslint-prettier', 'add ESLint & Prettier')
    .description(
      'Scaffold a React + Vite + TypeScript project with optional features'
    )
    .action(async (name?: string, options?: Record<string, unknown>) => {
      let projectPath: string | undefined;

      try {
        displayBanner();

        // Options are registered without defaults, so a truthy value below
        // means the flag was explicitly passed on the command line.
        const flagPackageManager =
          typeof options?.packageManager === 'string'
            ? options.packageManager
            : undefined;
        const skipInstall = options?.skipInstall === true;
        const answeredFeatures: FeatureFlags = {
          addTailwind: options?.addTailwind === true,
          addZustand: options?.addZustand === true,
          addReactRouter: options?.addReactRouter === true,
          addEslintPrettier: options?.addEslintPrettier === true,
        };
        const anyFeatureFlagSpecified = Object.values(answeredFeatures).some(
          (answered) => answered
        );

        // Fail fast on an invalid package manager before prompting
        if (flagPackageManager) {
          packageManagerSchema.parse(flagPackageManager);
        }

        // Project name — prompt only when not provided via CLI
        let projectName = name;
        if (!projectName) {
          projectName = await promptProjectName();
        } else {
          const validation = validateProjectName(projectName);
          if (!validation.valid) {
            logger.error(validation.error || 'Invalid project name');
            process.exit(1);
          }
        }

        // Package manager — the CLI flag applies in every mode; prompt only
        // when it was not provided
        const packageManager: PackageManager = flagPackageManager
          ? (flagPackageManager as PackageManager)
          : await promptPackageManager();

        // Features — any explicit --add-* flag switches to fully headless
        // mode (unspecified features default to false); otherwise prompt for
        // each toggle
        const features: FeatureFlags = anyFeatureFlagSpecified
          ? answeredFeatures
          : await promptFeatures();

        // Final validation through the Zod schema (name + package manager)
        const parsedOptions = createOptionsSchema.parse({
          name: projectName,
          packageManager,
          skipInstall,
          ...features,
        });

        const config: ProjectConfig = {
          ...parsedOptions,
        };

        // Check if directory already exists
        projectPath = path.resolve(config.name);
        if (await fs.pathExists(projectPath)) {
          logger.error(`Directory "${config.name}" already exists`);
          process.exit(1);
        }

        // Display configuration summary
        displaySummary(config);

        // Step 1: Scaffold the base Vite project
        logger.step(1, 4, 'Scaffolding React + Vite + TypeScript project');
        const viteService = new ViteService(config.packageManager);
        await viteService.scaffold(config.name, {
          eslint: config.addEslintPrettier,
        });
        logger.success('Scaffolded');

        // Step 2: Clean up base template and configure path aliases
        logger.step(2, 4, 'Configuring project');
        const featureService = new FeatureService(projectPath, config.packageManager, config.name);
        await featureService.cleanupBaseTemplate();
        await featureService.configurePathAliases();
        logger.success('Configured');

        // Step 3: Add requested features
        logger.step(3, 4, 'Adding features');
        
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

        // Step 4: Install dependencies (if not skipped)
        if (!config.skipInstall) {
          logger.step(4, 4, 'Installing dependencies');
          const packageManagerService = new PackageManagerService(config.packageManager);
          await packageManagerService.install(projectPath);
          logger.success('Dependencies installed');
        }

        // Display success message
        displaySuccess(config);

      } catch (error) {
        // Gracefully stop any active spinner (defensive — covers future spinner usage)
        const spinner = createSpinner();
        if (spinner.isActive()) {
          spinner.fail('Operation interrupted');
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