import { tailwindFeature } from './tailwind.js';
import { zustandFeature } from './zustand.js';
import { reactRouterFeature } from './react-router.js';
import { eslintPrettierFeature } from './eslint-prettier.js';
import type { FeatureDefinition } from './types.js';

/**
 * Every feature `devboiler add` understands, in the order it is presented.
 */
export const FEATURES: FeatureDefinition[] = [
  tailwindFeature,
  zustandFeature,
  reactRouterFeature,
  eslintPrettierFeature,
];

/**
 * Look up a feature by id (case-insensitive).
 */
export function getFeature(id: string): FeatureDefinition | undefined {
  const normalized = id.trim().toLowerCase();
  return FEATURES.find((feature) => feature.id === normalized);
}

/**
 * Ids of all addable features, e.g. for error messages.
 */
export function listFeatureIds(): string[] {
  return FEATURES.map((feature) => feature.id);
}

export * from './types.js';
export { loadProjectContext, detectPackageManager, isViteReactProject, readPackageJson, findMainCssFile, locateStylesheet, mainImportsStylesheet, isGitRepository, countUncommittedChanges, toPosix } from './project.js';
export type { MainCssFile } from './project.js';
export { renderUnifiedDiff, diffLines } from './diff.js';
export type { DiffLine, DiffLineType } from './diff.js';
export { applyPlan, FileTransaction, defaultInstallPackages, defaultRecordPackages } from './apply.js';
export type { ApplyPlanOptions, PackageInstaller, PackageRecorder } from './apply.js';
export { runAdd, buildPreviewLines, buildFeatureListLines } from './runAdd.js';
export type { RunAddOptions, RunAddResult, AddStatus } from './runAdd.js';
