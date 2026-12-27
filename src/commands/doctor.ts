import type { Command } from 'commander';
import chalk from 'chalk';
import spawn from 'cross-spawn';
import { logger } from '../utils/index.js';
import { createSpinner } from '../utils/index.js';
import {
  MINIMUM_NODE_VERSION,
  isSupportedNodeVersion,
} from '../utils/index.js';
import type { DoctorCheckResult } from '../types/index.js';

/**
 * Display the doctor ASCII banner
 */
function displayDoctorBanner(): void {
  logger.log('');
  logger.log(`  ${chalk.bold('╔══════════════════════════════════╗')}`);
  logger.log(`  ${chalk.bold('║')}        ${chalk.cyan('DEVBOILER DOCTOR')}        ${chalk.bold('║')}`);
  logger.log(`  ${chalk.bold('║')}   System Prerequisites Checker  ${chalk.bold('║')}`);
  logger.log(`  ${chalk.bold('╚══════════════════════════════════╝')}`);
  logger.log('');
}

/**
 * Render a single check result with a context-aware indicator.
 * Mandatory checks use ✓ (green) / ✗ (red).
 * Optional checks use ✓ (green) / ! (yellow) and surface the check's real
 * message (which carries the install URL) instead of a generic label.
 */
function renderCheck(
  result: DoctorCheckResult,
  mandatory: boolean
): void {
  if (result.passed) {
    console.log(
      `  ${chalk.green('✓')}  ${chalk.bold(result.name)}  ${chalk.green(result.message)}`
    );
  } else if (mandatory) {
    console.log(
      `  ${chalk.red('✗')}  ${chalk.bold(result.name)}  ${chalk.red(result.message)}`
    );
  } else {
    // Optional tool missing — surface the check's message (which carries
    // the install URL) instead of discarding it behind a generic label
    console.log(
      `  ${chalk.yellow('!')}  ${chalk.bold(result.name)}  ${chalk.yellow(result.message)} ${chalk.dim('(optional)')}`
    );
  }
}

/**
 * Whether a binary exists in PATH. Uses `where` on Windows and `which`
 * elsewhere, spawned through cross-spawn (no shell).
 */
function binaryExists(binary: string): boolean {
  const locator = process.platform === 'win32' ? 'where' : 'which';
  const result = spawn.sync(locator, [binary], { stdio: 'ignore' });
  return !result.error && result.status === 0;
}

/**
 * First line of `<binary> --version`, or null when the binary cannot run.
 */
function readVersion(binary: string): string | null {
  const result = spawn.sync(binary, ['--version'], {
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  if (
    result.error ||
    result.status !== 0 ||
    typeof result.stdout !== 'string'
  ) {
    return null;
  }
  return result.stdout.trim().split(/\r?\n/)[0]?.trim() ?? '';
}

/**
 * Check Node.js version against the minimum baseline
 */
async function checkNodeVersion(): Promise<DoctorCheckResult> {
  const version = process.version;

  if (isSupportedNodeVersion(version)) {
    return {
      name: 'Node.js',
      passed: true,
      message: `${version} (>= ${MINIMUM_NODE_VERSION})`,
    };
  }

  return {
    name: 'Node.js',
    passed: false,
    message: `${version} (< ${MINIMUM_NODE_VERSION}) — upgrade required (https://nodejs.org/en/download)`,
  };
}

/**
 * Check if a package manager is available and return its version
 */
async function checkPackageManager(name: string): Promise<DoctorCheckResult> {
  if (binaryExists(name)) {
    const version = readVersion(name);
    if (version !== null) {
      return {
        name,
        passed: true,
        message: version,
      };
    }
  }

  const installUrl = name === 'pnpm'
    ? 'https://pnpm.io/installation'
    : name === 'yarn'
      ? 'https://yarnpkg.com'
      : 'https://www.npmjs.com';

  return {
    name,
    passed: false,
    message: `not found — install at ${installUrl}`,
  };
}

/**
 * Check if git is installed
 */
async function checkGit(): Promise<DoctorCheckResult> {
  if (binaryExists('git')) {
    const version = readVersion('git');
    if (version) {
      return {
        name: 'git',
        passed: true,
        message: version,
      };
    }
  }

  return {
    name: 'git',
    passed: false,
    message: 'not found — install at https://git-scm.com',
  };
}

/**
 * Names of checks that are mandatory for scaffolding. git is deliberately
 * optional: scaffolding never invokes it, so a missing git is a warning.
 */
const MANDATORY_CHECKS = new Set(['Node.js', 'npm']);

/**
 * Render the final dashboard of all check results.
 * Only mandatory failures trigger the final error banner.
 */
function renderDashboard(results: DoctorCheckResult[]): void {
  logger.header('System Prerequisites');

  for (const result of results) {
    renderCheck(result, MANDATORY_CHECKS.has(result.name));
  }

  console.log('');

  // Determine verdict based solely on mandatory checks
  const mandatoryFailed = results.some(
    (r) => MANDATORY_CHECKS.has(r.name) && !r.passed
  );

  const optionalMissing = results.filter(
    (r) => !MANDATORY_CHECKS.has(r.name) && !r.passed
  );

  if (mandatoryFailed) {
    logger.error(
      'Some required tools are missing. Please install them and try again.'
    );
  } else if (optionalMissing.length > 0) {
    logger.success('Environment is ready for scaffolding!');
    logger.warning(
      'Some optional tools are missing — install them (see the URLs above) if you plan to use them.'
    );
  } else {
    logger.success('Environment is fully prepped for scaffolding!');
  }

  console.log('');
}

/**
 * Doctor command implementation
 * Runs system diagnostic checks to verify the local environment
 * has the proper tooling for DevBoiler scaffolding.
 */
export function doctorCommand(program: Command): void {
  program
    .command('doctor')
    .description('Check system prerequisites for running DevBoiler')
    .action(async () => {
      const spinner = createSpinner();

      try {
        displayDoctorBanner();

        spinner.start('Checking system prerequisites...');

        // Run all diagnostic checks in parallel
        const [nodeCheck, npmCheck, pnpmCheck, yarnCheck, gitCheck] =
          await Promise.all([
            checkNodeVersion(),
            checkPackageManager('npm'),
            checkPackageManager('pnpm'),
            checkPackageManager('yarn'),
            checkGit(),
          ]);

        spinner.succeed('Prerequisites checked');

        // Render the beautiful dashboard
        renderDashboard([nodeCheck, npmCheck, pnpmCheck, yarnCheck, gitCheck]);
      } catch (error) {
        spinner.fail('Doctor check failed');

        const errorMessage =
          error instanceof Error
            ? error.message
            : 'An unexpected error occurred';

        logger.error(`Doctor diagnostics encountered an error: ${errorMessage}`);
        process.exit(1);
      }
    });
}