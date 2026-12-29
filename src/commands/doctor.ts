import type { Command } from 'commander';
import chalk from 'chalk';
import spawn from 'cross-spawn';
import { logger } from '../utils/index.js';
import { createSpinner } from '../utils/index.js';
import {
  MINIMUM_NODE_VERSION,
  isSupportedNodeVersion,
} from '../utils/index.js';
import {
  ENVIRONMENT_CHECK_IDS,
  buildDoctorReport,
  doctorExitCode,
  environmentFinding,
  runProjectChecks,
} from '../doctor/index.js';
import type { DoctorCheckResult, DoctorFinding } from '../types/index.js';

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
 * Indicator glyph for a finding. Pass/fail/warn keep the glyphs doctor has
 * always used; `?` marks a check that could not run, `·` one that does not
 * apply to this project.
 */
function indicator(finding: DoctorFinding): string {
  switch (finding.status) {
    case 'pass':
      return chalk.green('✓');
    case 'warn':
      return chalk.yellow('!');
    case 'fail':
      return chalk.red('✗');
    case 'could-not-check':
      return chalk.yellow('?');
    case 'not-applicable':
      return chalk.dim('·');
  }
}

/** Paint a summary in the colour of its status. */
function paint(finding: DoctorFinding, text: string): string {
  switch (finding.status) {
    case 'pass':
      return chalk.green(text);
    case 'warn':
    case 'could-not-check':
      return chalk.yellow(text);
    case 'fail':
      return chalk.red(text);
    case 'not-applicable':
      return chalk.dim(text);
  }
}

/** Trailing hint that explains a non-pass, non-fail row. */
function hint(finding: DoctorFinding): string {
  switch (finding.status) {
    case 'warn':
      return ` ${chalk.dim('(optional)')}`;
    case 'could-not-check':
      return ` ${chalk.dim('(could not check)')}`;
    case 'not-applicable':
      return ` ${chalk.dim('(not applicable)')}`;
    default:
      return '';
  }
}

/**
 * Render a single check row with a context-aware indicator.
 * Mandatory environment checks use ✓ (green) / ✗ (red); optional ones use
 * ! (yellow) and keep the check's real message (which carries the install URL).
 */
function renderCheck(finding: DoctorFinding): void {
  console.log(
    `  ${indicator(finding)}  ${chalk.bold(finding.name)}  ${paint(
      finding,
      finding.summary
    )}${hint(finding)}`
  );
  for (const detail of finding.details ?? []) {
    console.log(`     ${chalk.dim(detail)}`);
  }
}

/**
 * Render a ready-to-paste fix prompt. Doctor never applies these itself: the
 * prompt is for the user to hand to a coding agent.
 */
function renderFixPrompt(fix: string): void {
  console.log('');
  console.log(`  ${chalk.cyan('Fix prompt')} ${chalk.dim('(paste into your coding agent)')}`);
  for (const line of fix.split('\n')) {
    if (line.length === 0) {
      console.log(`  ${chalk.dim('│')}`);
      continue;
    }
    console.log(`  ${chalk.dim('│')} ${line}`);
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
 * The environment checks with their stable report ids. They run concurrently
 * and never look at the project.
 */
const ENVIRONMENT_CHECKS: Array<{
  id: (typeof ENVIRONMENT_CHECK_IDS)[keyof typeof ENVIRONMENT_CHECK_IDS];
  run(): Promise<DoctorCheckResult>;
}> = [
  { id: ENVIRONMENT_CHECK_IDS.node, run: checkNodeVersion },
  { id: ENVIRONMENT_CHECK_IDS.npm, run: () => checkPackageManager('npm') },
  { id: ENVIRONMENT_CHECK_IDS.pnpm, run: () => checkPackageManager('pnpm') },
  { id: ENVIRONMENT_CHECK_IDS.yarn, run: () => checkPackageManager('yarn') },
  { id: ENVIRONMENT_CHECK_IDS.git, run: checkGit },
];

/**
 * Run the environment checks and map them to report rows: a missing mandatory
 * tool is a `fail`, a missing optional one a `warn` — the distinction the
 * dashboard has always made.
 */
async function runEnvironmentChecks(): Promise<DoctorFinding[]> {
  return Promise.all(
    ENVIRONMENT_CHECKS.map(async (check) => {
      const result = await check.run();
      return environmentFinding(
        check.id,
        result,
        MANDATORY_CHECKS.has(result.name)
      );
    })
  );
}

/**
 * Render the prerequisites dashboard and its verdict. The wording is unchanged
 * from previous releases, so `doctor` reads the same outside a project.
 */
function renderDashboard(findings: DoctorFinding[]): void {
  logger.header('System Prerequisites');

  for (const finding of findings) {
    renderCheck(finding);
  }

  console.log('');

  const mandatoryFailed = findings.some(
    (finding) => finding.status === 'fail'
  );
  const optionalMissing = findings.filter(
    (finding) => finding.status === 'warn'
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
 * Render the project dashboard: one row per check, then the fix prompts for the
 * failed ones, then the project verdict.
 *
 * Outside a Vite + React project nothing is printed at all, which is exactly
 * what `doctor` did before 1.4.0.
 */
function renderProjectDashboard(
  findings: DoctorFinding[],
  isViteReactProject: boolean
): void {
  if (!isViteReactProject) {
    return;
  }

  logger.header('Project Checks');

  for (const finding of findings) {
    renderCheck(finding);
  }

  const failed = findings.filter((finding) => finding.status === 'fail');
  const unchecked = findings.filter(
    (finding) => finding.status === 'could-not-check'
  );

  for (const finding of failed) {
    if (finding.fix) {
      renderFixPrompt(finding.fix);
    }
  }

  console.log('');

  if (failed.length > 0) {
    logger.error(
      `${failed.length} project check${
        failed.length === 1 ? '' : 's'
      } failed — doctor changed nothing; hand each fix prompt above to your coding agent.`
    );
  } else if (unchecked.length > 0) {
    logger.warning(
      `${unchecked.length} project check${
        unchecked.length === 1 ? '' : 's'
      } could not be completed — see the rows marked "could not check".`
    );
  } else {
    logger.success('Project checks passed!');
  }

  console.log('');
}

/**
 * Doctor command implementation.
 *
 * Runs two groups of read-only checks and reports them together:
 * - environment: Node.js, npm, pnpm, yarn, git (unchanged since 1.3.x)
 * - project: the five checks in `src/doctor/projectChecks.ts`, only inside a
 *   Vite + React project
 *
 * `--json` prints the report and nothing else on stdout. In both modes doctor
 * exits 1 when at least one check failed and 0 when there were no problems.
 */
export function doctorCommand(program: Command): void {
  program
    .command('doctor')
    .description(
      'Check system prerequisites and, inside a Vite + React project, the project itself'
    )
    .option('--json', 'print a machine-readable report (stdout is JSON only)')
    .action(async (options: { json?: boolean }) => {
      const asJson = options?.json === true;
      const spinner = createSpinner();

      try {
        // In --json mode nothing may reach stdout before the payload, so the
        // banner and the spinner are skipped entirely.
        if (!asJson) {
          displayDoctorBanner();
          spinner.start('Checking system prerequisites...');
        }

        const environmentFindings = await runEnvironmentChecks();
        const project = await runProjectChecks(process.cwd());

        const report = buildDoctorReport({
          project: {
            root: process.cwd(),
            isViteReactProject: project.isViteReactProject,
            packageManager: project.packageManager,
          },
          checks: [...environmentFindings, ...project.findings],
        });
        process.exitCode = doctorExitCode(report);

        if (asJson) {
          process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
          return;
        }

        spinner.succeed(
          project.isViteReactProject
            ? 'Prerequisites and project checked'
            : 'Prerequisites checked'
        );

        renderDashboard(environmentFindings);
        renderProjectDashboard(project.findings, project.isViteReactProject);
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : 'An unexpected error occurred';

        if (asJson) {
          const report = buildDoctorReport({
            project: {
              root: process.cwd(),
              isViteReactProject: false,
              packageManager: null,
            },
            checks: [],
            error: message,
          });
          process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
          process.exitCode = doctorExitCode(report);
          return;
        }

        spinner.fail('Doctor check failed');
        logger.error(`Doctor diagnostics encountered an error: ${message}`);
        process.exitCode = 1;
      }
    });
}
