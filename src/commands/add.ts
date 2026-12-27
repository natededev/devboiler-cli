import type { Command } from 'commander';
import { ZodError } from 'zod';
import { logger, killAllChildProcesses } from '../utils/index.js';
import { packageManagerSchema } from '../schemas/index.js';
import {
  FileTransaction,
  runAdd,
  buildFeatureListLines,
  parseAiTools,
} from '../features/index.js';
import type { AiTool, PackageManager } from '../types/index.js';

/**
 * Register the `add` command.
 *
 * The command is deliberately thin: feature planning, previewing and the
 * transactional apply live in src/features, while this file owns argument
 * parsing, the not-a-project error, and Ctrl+C cleanup.
 */
export function addCommand(program: Command): void {
  program
    .command('add')
    .argument(
      '[feature]',
      'feature id (tailwind, zustand, react-router, eslint-prettier, ai-rules)'
    )
    .option('-y, --yes', 'apply without asking for confirmation')
    .option('--dry-run', 'print the planned changes without writing anything')
    .option(
      '--tools <tools>',
      'AI tools for ai-rules: claude, gemini, copilot, cline, cursor, all'
    )
    .option(
      '-p, --package-manager <manager>',
      'package manager (npm, pnpm, yarn) — defaults to the project lockfile'
    )
    .option(
      '--skip-install',
      'record the latest package versions in package.json instead of installing'
    )
    .option('--force', 'skip the uncommitted-changes confirmation')
    .description(
      'Add a feature to an existing Vite + React + TypeScript project'
    )
    .action(async (feature?: string, options?: Record<string, unknown>) => {
      let interrupted = false;
      let transaction: FileTransaction | undefined;

      const handleInterrupt = async (signal: NodeJS.Signals): Promise<void> => {
        if (interrupted) {
          process.exit(130);
        }
        interrupted = true;

        killAllChildProcesses();
        logger.log('');
        logger.error(`Received ${signal} — add cancelled`);

        if (transaction) {
          try {
            await transaction.rollback();
            logger.info('Restored the original project files');
          } catch {
            logger.warning('Could not fully restore the project files');
          }
        }

        process.exit(130);
      };
      const onInterrupt = (signal: NodeJS.Signals): void => {
        void handleInterrupt(signal);
      };
      process.on('SIGINT', onInterrupt);
      process.on('SIGTERM', onInterrupt);

      try {
        if (!feature) {
          for (const line of buildFeatureListLines()) {
            logger.log(line);
          }
          process.exit(1);
        }

        const flagPackageManager =
          typeof options?.packageManager === 'string'
            ? options.packageManager
            : undefined;
        if (flagPackageManager) {
          packageManagerSchema.parse(flagPackageManager);
        }

        let aiTools: AiTool[] | undefined;
        if (typeof options?.tools === 'string') {
          try {
            aiTools = parseAiTools(options.tools);
          } catch (error) {
            logger.error(
              error instanceof Error ? error.message : String(error)
            );
            process.exit(1);
          }
        }

        const projectRoot = process.cwd();
        transaction = new FileTransaction(projectRoot);

        const result = await runAdd({
          projectRoot,
          featureId: feature,
          packageManager: flagPackageManager as PackageManager | undefined,
          skipInstall: options?.skipInstall === true,
          dryRun: options?.dryRun === true,
          yes: options?.yes === true,
          force: options?.force === true,
          aiTools,
          transaction,
        });

        process.exit(result.exitCode);
      } catch (error) {
        if (interrupted) {
          return;
        }

        if (transaction) {
          try {
            await transaction.rollback();
          } catch {
            logger.warning('Could not fully restore the project files');
          }
        }

        if (error instanceof ZodError) {
          const details = error.issues
            .map((issue) => issue.message)
            .join('; ');
          logger.error(`Invalid option: ${details}`);
        } else {
          const message =
            error instanceof Error ? error.message : String(error);
          logger.error(`Adding the feature failed — original files restored`);
          logger.error(message);
          logger.info(
            'package.json and lockfiles were restored; node_modules may need a re-install.'
          );
        }

        process.exit(1);
      }
    });
}
