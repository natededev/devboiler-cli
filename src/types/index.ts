/**
 * Package manager options supported by DevBoiler
 */
export type PackageManager = 'npm' | 'pnpm' | 'yarn';

/**
 * AI coding assistants DevBoiler can generate instruction files for.
 * AGENTS.md is always generated, so no tool id represents it.
 */
export type AiTool = 'claude' | 'gemini' | 'copilot' | 'cline' | 'cursor';

/**
 * Feature flags for progressive enhancement
 */
export interface FeatureFlags {
  addTailwind: boolean;
  addZustand: boolean;
  addReactRouter: boolean;
  addEslintPrettier: boolean;
}

/**
 * Complete project configuration options
 */
export interface CreateProjectConfig {
  name: string;
  packageManager: PackageManager;
  skipInstall: boolean;
}

/**
 * Combined configuration with feature flags
 */
export interface ProjectConfig extends CreateProjectConfig, FeatureFlags {
  /** Selected AI tools, or null when no AI instruction files should be made. */
  aiTools: AiTool[] | null;
}

/**
 * Result of a single doctor diagnostic check
 */
export interface DoctorCheckResult {
  name: string;
  passed: boolean;
  message: string;
}

/**
 * Outcome of one doctor check.
 *
 * - `pass` — checked, nothing to report
 * - `warn` — checked, a non-blocking problem (e.g. an optional tool is missing)
 * - `fail` — checked, there is a problem the user has to fix
 * - `could-not-check` — the config needed for the check could not be read
 *   reliably, so doctor deliberately does not guess
 * - `not-applicable` — there is nothing to check (no Tailwind, no AI files, ...)
 */
export type DoctorCheckStatus =
  | 'pass'
  | 'warn'
  | 'fail'
  | 'could-not-check'
  | 'not-applicable';

/**
 * Which part of the run a check belongs to: the machine (environment) or the
 * project in the current working directory.
 */
export type DoctorCheckScope = 'environment' | 'project';

/**
 * One row of the doctor report. Project rows carry a `fix` prompt that can be
 * pasted into a coding agent; doctor itself never changes anything.
 */
export interface DoctorFinding {
  /** Stable, machine-readable id (part of the `--json` contract). */
  id: string;
  scope: DoctorCheckScope;
  status: DoctorCheckStatus;
  /** Short human label, e.g. "AI rules up to date". */
  name: string;
  /** Plain-language explanation of what was found. */
  summary: string;
  /** Extra lines: the files involved or the reasons behind a finding. */
  details?: string[];
  /** Ready-to-paste prompt for a coding agent (only set for project findings). */
  fix?: string;
}

/**
 * The project the checks ran against.
 */
export interface DoctorProjectSummary {
  root: string;
  isViteReactProject: boolean;
  packageManager: PackageManager | null;
}

/**
 * Counts per status, so a consumer does not have to walk `checks`.
 */
export interface DoctorSummary {
  total: number;
  pass: number;
  warn: number;
  fail: number;
  couldNotCheck: number;
  notApplicable: number;
}

/**
 * The `--json` payload. `schemaVersion` only changes when the shape changes
 * in a breaking way, and check ids never change.
 */
export interface DoctorReport {
  schemaVersion: 1;
  project: DoctorProjectSummary;
  checks: DoctorFinding[];
  summary: DoctorSummary;
  /** Set instead of the normal payload when doctor itself crashed. */
  error?: string;
}
