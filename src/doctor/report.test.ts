import { describe, expect, it } from 'vitest';
import {
  ENVIRONMENT_CHECK_IDS,
  buildDoctorReport,
  doctorExitCode,
  environmentFinding,
  projectVerdict,
  summarize,
} from './report.js';
import type { DoctorFinding, DoctorProjectSummary } from '../types/index.js';

const PROJECT: DoctorProjectSummary = {
  root: '/tmp/app',
  isViteReactProject: true,
  packageManager: 'npm',
};

function finding(
  overrides: Partial<DoctorFinding> = {}
): DoctorFinding {
  return {
    id: 'project.lockfiles',
    scope: 'project',
    status: 'pass',
    name: 'Single lockfile',
    summary: 'package-lock.json is the only lockfile.',
    ...overrides,
  };
}

describe('environmentFinding', () => {
  it('maps a passing check to pass', () => {
    const result = environmentFinding(
      ENVIRONMENT_CHECK_IDS.node,
      { name: 'Node.js', passed: true, message: 'v24.24.0' },
      true
    );

    expect(result.status).toBe('pass');
    expect(result.scope).toBe('environment');
    expect(result.id).toBe('env.node');
    expect(result.details).toBeUndefined();
    expect(result.fix).toBeUndefined();
  });

  it('maps a missing mandatory tool to fail', () => {
    const result = environmentFinding(
      ENVIRONMENT_CHECK_IDS.npm,
      { name: 'npm', passed: false, message: 'not found' },
      true
    );

    expect(result.status).toBe('fail');
  });

  it('maps a missing optional tool to warn', () => {
    const result = environmentFinding(
      ENVIRONMENT_CHECK_IDS.git,
      { name: 'git', passed: false, message: 'not found' },
      false
    );

    expect(result.status).toBe('warn');
  });
});

describe('summarize', () => {
  it('counts every status', () => {
    const summary = summarize([
      finding(),
      finding({ id: 'a', status: 'warn' }),
      finding({ id: 'b', status: 'fail' }),
      finding({ id: 'c', status: 'could-not-check' }),
      finding({ id: 'd', status: 'not-applicable' }),
    ]);

    expect(summary).toEqual({
      total: 5,
      pass: 1,
      warn: 1,
      fail: 1,
      couldNotCheck: 1,
      notApplicable: 1,
    });
  });

  it('returns zeroes for an empty report', () => {
    expect(summarize([])).toEqual({
      total: 0,
      pass: 0,
      warn: 0,
      fail: 0,
      couldNotCheck: 0,
      notApplicable: 0,
    });
  });
});

describe('buildDoctorReport', () => {
  it('keeps the given order and adds the summary', () => {
    const report = buildDoctorReport({
      project: PROJECT,
      checks: [finding({ id: 'env.node', scope: 'environment' }), finding()],
    });

    expect(report.schemaVersion).toBe(1);
    expect(report.project).toEqual(PROJECT);
    expect(report.checks.map((check) => check.id)).toEqual([
      'env.node',
      'project.lockfiles',
    ]);
    expect(report.summary.total).toBe(2);
    expect(report.error).toBeUndefined();
  });

  it('round-trips through JSON without undefined keys or ANSI codes', () => {
    const report = buildDoctorReport({
      project: PROJECT,
      checks: [
        finding(),
        finding({ id: 'x', status: 'fail', details: ['a', 'b'], fix: 'do it' }),
      ],
    });

    const json = JSON.stringify(report, null, 2);
    const parsed = JSON.parse(json) as typeof report;

    expect(parsed).toEqual(report);
    expect(json).not.toContain('\u001b[');
    expect(Object.keys(parsed.checks[0] ?? {})).toEqual([
      'id',
      'scope',
      'status',
      'name',
      'summary',
    ]);
  });

  it('records a crash as an error', () => {
    const report = buildDoctorReport({
      project: { ...PROJECT, isViteReactProject: false, packageManager: null },
      checks: [],
      error: 'boom',
    });

    expect(report.error).toBe('boom');
    expect(report.summary.total).toBe(0);
  });
});

describe('projectVerdict', () => {
  it('says the checks passed when nothing is wrong', () => {
    const verdict = projectVerdict([
      finding(),
      finding({ id: 'a', status: 'not-applicable' }),
    ]);

    expect(verdict.level).toBe('success');
    expect(verdict.message).toBe('Project checks passed!');
  });

  it('says how many checks could not be checked instead of claiming a pass', () => {
    const verdict = projectVerdict([
      finding(),
      finding({ id: 'a', status: 'not-applicable' }),
      finding({ id: 'b', status: 'could-not-check' }),
    ]);

    expect(verdict.level).toBe('warning');
    expect(verdict.message).toContain('1 of 3 project checks could not be checked');
    expect(verdict.message).toContain('could not check');
    expect(verdict.message).not.toContain('passed');
  });

  it('keeps the unverified count when a different check failed', () => {
    const verdict = projectVerdict([
      finding({ id: 'a', status: 'fail' }),
      finding({ id: 'b', status: 'could-not-check' }),
      finding({ id: 'c', status: 'could-not-check' }),
      finding({ id: 'd', status: 'pass' }),
    ]);

    expect(verdict.level).toBe('error');
    expect(verdict.message).toContain('1 project check failed');
    expect(verdict.message).toContain('2 of 4 could not be checked');
    expect(verdict.message).not.toContain('passed');
  });

  it('reports a failure without an unchecked clause when every check ran', () => {
    const verdict = projectVerdict([
      finding({ id: 'a', status: 'fail' }),
      finding({ id: 'b', status: 'pass' }),
    ]);

    expect(verdict.level).toBe('error');
    expect(verdict.message).toContain('1 project check failed');
    expect(verdict.message).not.toContain('could not be checked');
  });

  it('does not change the exit code for an unverified check', () => {
    const report = buildDoctorReport({
      project: PROJECT,
      checks: [
        finding({ id: 'a', status: 'could-not-check' }),
        finding({ id: 'b', status: 'pass' }),
      ],
    });

    expect(doctorExitCode(report)).toBe(0);
    expect(projectVerdict(report.checks).level).toBe('warning');
  });
});

describe('doctorExitCode', () => {
  it('is 0 when nothing failed', () => {
    const report = buildDoctorReport({
      project: PROJECT,
      checks: [
        finding(),
        finding({ id: 'a', status: 'warn' }),
        finding({ id: 'b', status: 'could-not-check' }),
        finding({ id: 'c', status: 'not-applicable' }),
      ],
    });

    expect(doctorExitCode(report)).toBe(0);
  });

  it('is 1 when a check failed', () => {
    const report = buildDoctorReport({
      project: PROJECT,
      checks: [finding({ status: 'fail' })],
    });

    expect(doctorExitCode(report)).toBe(1);
  });

  it('is 1 when doctor crashed', () => {
    const report = buildDoctorReport({
      project: PROJECT,
      checks: [],
      error: 'boom',
    });

    expect(doctorExitCode(report)).toBe(1);
  });
});
