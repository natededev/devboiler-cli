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

/**
 * The verdict line that closes the project dashboard. The level decides how the
 * command paints it: green for success, yellow for a warning, red for an error.
 */
export interface DoctorVerdict {
  level: 'success' | 'warning' | 'error';
  message: string;
}

/**
 * Last line of the project dashboard.
 *
 * A check doctor could not run is never presented as a pass: as soon as one
 * project check is `could-not-check`, the verdict says how many of them could
 * not be checked instead of claiming the checks passed. The exit code stays 0
 * (`doctorExitCode`), because doctor did not verify a problem.
 */
export function projectVerdict(findings: DoctorFinding[]): DoctorVerdict {
  const total = findings.length;
  const failed = findings.filter(
    (finding) => finding.status === 'fail'
  ).length;
  const unchecked = findings.filter(
    (finding) => finding.status === 'could-not-check'
  ).length;

  if (failed > 0) {
    const uncheckedPart =
      unchecked === 0
        ? ''
        : ` and ${unchecked} of ${total} could not be checked`;
    return {
      level: 'error',
      message: `${failed} project check${
        failed === 1 ? '' : 's'
      } failed${uncheckedPart} — doctor changed nothing; hand each fix prompt above to your coding agent.`,
    };
  }

  if (unchecked > 0) {
    return {
      level: 'warning',
      message: `${unchecked} of ${total} project check${
        total === 1 ? '' : 's'
      } could not be checked — see the rows marked "could not check"; doctor does not count them as passes.`,
    };
  }

  return { level: 'success', message: 'Project checks passed!' };
}
