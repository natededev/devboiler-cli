import type { AiTool, PackageManager } from '../types/index.js';

/**
 * Identifier of every feature `devboiler add` understands.
 */
export type FeatureId =
  | 'tailwind'
  | 'zustand'
  | 'react-router'
  | 'eslint-prettier'
  | 'ai-rules';

/**
 * Minimal shape of a project's package.json that the add flow reads.
 */
export interface PackageJsonData {
  name?: string;
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  [key: string]: unknown;
}

/**
 * Everything a feature needs to plan its work. Built by reading the project;
 * nothing here is written back until the plan is applied.
 */
export interface ProjectContext {
  root: string;
  packageManager: PackageManager;
  skipInstall: boolean;
  packageJson: PackageJsonData;
  packageJsonRaw: string;
  /**
   * AI tools selected for the `ai-rules` feature. Other features ignore it.
   * Undefined means "use the defaults" when the feature runs in headless mode.
   */
  aiTools?: AiTool[];
}

/**
 * A package the plan wants installed. `dev` selects devDependencies.
 */
export interface PlannedPackage {
  name: string;
  dev: boolean;
}

/**
 * A file the plan wants to create. Creation only happens when the file does
 * not exist yet — an existing file is never overwritten.
 */
export interface PlannedFileCreate {
  path: string;
  content: string;
}

/**
 * A file the plan wants to rewrite, carrying the original content so the
 * preview can diff it and apply can restore it.
 */
export interface PlannedFileModify {
  path: string;
  before: string;
  after: string;
}

/**
 * Result of planning a single feature. Pure data: nothing is written.
 */
export interface FeaturePlan {
  featureId: FeatureId;
  label: string;
  packages: PlannedPackage[];
  creates: PlannedFileCreate[];
  modifies: PlannedFileModify[];
  /** Manual steps the CLI cannot perform safely (printed after the preview). */
  notes: string[];
  /**
   * Files the plan could not touch because their devboiler markers are broken.
   * `add` refuses to guess about these files and reports them instead.
   */
  skipped?: Array<{ path: string; reason: string }>;
}

/**
 * Presence probe result — `detail` explains why the feature is considered
 * already present so the CLI can say something concrete.
 */
export interface FeaturePresence {
  present: boolean;
  detail: string;
}

/**
 * Registry entry for an addable feature.
 */
export interface FeatureDefinition {
  id: FeatureId;
  /** Human readable name, e.g. "Tailwind CSS". */
  label: string;
  /** One-line description used by the feature list. */
  summary: string;
  /** Read-only probe. Must not modify the project. */
  detect(project: ProjectContext): Promise<FeaturePresence>;
  /** Read-only planning. Must not modify the project. */
  plan(project: ProjectContext): Promise<FeaturePlan>;
}

/**
 * Build an empty plan for a feature; features add to it.
 */
export function createPlan(
  feature: Pick<FeatureDefinition, 'id' | 'label'>
): FeaturePlan {
  return {
    featureId: feature.id,
    label: feature.label,
    packages: [],
    creates: [],
    modifies: [],
    notes: [],
  };
}
