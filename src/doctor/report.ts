import type {
  DoctorCheckResult,
  DoctorCheckStatus,
  DoctorFinding,
  DoctorProjectSummary,
  DoctorReport,
  DoctorSummary,
} from '../types/index.js';

/**
 * Stable ids of the environment checks. Like the project ids these are part of
 * the `--json` contract and never change meaning.
 */
export const ENVIRONMENT_CHECK_IDS = {
  node: 'env.node',
  npm: 'env.npm',
  pnpm: 'env.pnpm',
  yarn: 'env.yarn',
  git: 'env.git',
} as const;

/**
 * Map one environment check to a report row.
 *
 * A missing mandatory tool is a `fail` (devboiler cannot scaffold without it);
 * a missing optional tool is a `warn`, because doctor has always treated pnpm,
 * yarn and git as optional.
 */
export function environmentFinding(
  id: (typeof ENVIRONMENT_CHECK_IDS)[keyof typeof ENVIRONMENT_CHECK_IDS],
  result: DoctorCheckResult,
  mandatory: boolean
): DoctorFinding {
  let status: DoctorCheckStatus = 'pass';
  if (!result.passed) {
    status = mandatory ? 'fail' : 'warn';
  }
  return {
    id,
    scope: 'environment',
    status,
    name: result.name,
    summary: result.message,
  };
}

/** Count the checks per status. */
export function summarize(checks: DoctorFinding[]): DoctorSummary {
  const summary: DoctorSummary = {
    total: checks.length,
    pass: 0,
    warn: 0,
    fail: 0,
    couldNotCheck: 0,
    notApplicable: 0,
  };
  for (const check of checks) {
    switch (check.status) {
      case 'pass':
        summary.pass += 1;
        break;
      case 'warn':
        summary.warn += 1;
        break;
      case 'fail':
        summary.fail += 1;
        break;
      case 'could-not-check':
        summary.couldNotCheck += 1;
        break;
      case 'not-applicable':
        summary.notApplicable += 1;
        break;
    }
  }
  return summary;
}

/**
 * Assemble the `--json` payload. `checks` keeps the order it was given in:
 * environment checks first, then the five project checks.
 */
export function buildDoctorReport(input: {
  project: DoctorProjectSummary;
  checks: DoctorFinding[];
  error?: string;
}): DoctorReport {
  const report: DoctorReport = {
    schemaVersion: 1,
    project: input.project,
    checks: input.checks,
    summary: summarize(input.checks),
  };
  if (input.error !== undefined) {
    report.error = input.error;
  }
  return report;
}

/**
 * Exit code for a report: 1 when at least one check failed (or doctor itself
 * crashed), 0 when there are no problems.
 *
 * `warn` (an optional tool is missing), `could-not-check` and
 * `not-applicable` never change the exit code: doctor reports them but does
 * not claim a problem it could not verify.
 */
export function doctorExitCode(report: DoctorReport): number {
  return report.summary.fail > 0 || report.error !== undefined ? 1 : 0;
}
