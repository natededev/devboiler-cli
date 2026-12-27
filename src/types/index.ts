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
