import {
  DEFAULT_AI_TOOLS,
  buildAiRulesPlan,
  createProjectSnapshot,
  planAiRulesFiles,
} from '../services/aiRules.js';
import { applyPlan } from './apply.js';
import type {
  FeatureDefinition,
  FeaturePlan,
  FeaturePresence,
  ProjectContext,
} from './types.js';
import type { AiTool, PackageManager } from '../types/index.js';

/**
 * Tools a plan should cover. `create` and the command layer resolve the
 * interactive/default selection first; the fallback keeps direct callers safe.
 */
function selectedTools(project: ProjectContext): AiTool[] {
  return project.aiTools && project.aiTools.length > 0
    ? project.aiTools
    : DEFAULT_AI_TOOLS;
}

/**
 * A project is "already present" only when every selected file already
 * contains the exact managed content that would be written now. Re-running
 * after the project changes therefore refreshes the block instead of becoming
 * a no-op.
 */
async function detect(project: ProjectContext): Promise<FeaturePresence> {
  const snapshot = await createProjectSnapshot(
    project.root,
    project.packageManager
  );
  const files = await planAiRulesFiles(snapshot, selectedTools(project));
  const skipped = files.filter((file) => file.mode === 'skipped');
  const pending = files.filter(
    (file) => file.mode !== 'unchanged' && file.mode !== 'skipped'
  );

  if (pending.length === 0 && skipped.length === 0) {
    return {
      present: true,
      detail: 'AGENTS.md and the selected tool files are already up to date',
    };
  }

  if (pending.length === 0) {
    return {
      present: false,
      detail: `Skipped because the devboiler markers are broken: ${skipped
        .map((file) => file.path)
        .join(', ')}`,
    };
  }

  return {
    present: false,
    detail: `Instruction files to write: ${pending
      .map((file) => file.path)
      .join(', ')}`,
  };
}

async function plan(project: ProjectContext): Promise<FeaturePlan> {
  const snapshot = await createProjectSnapshot(
    project.root,
    project.packageManager
  );
  return buildAiRulesPlan(snapshot, selectedTools(project));
}

export const aiRulesFeature: FeatureDefinition = {
  id: 'ai-rules',
  label: 'AI assistant rules',
  summary:
    'AGENTS.md plus instruction files for Claude, Gemini, Copilot, and Cline',
  detect,
  plan,
};

/** Result of writing AI rules at the end of `devboiler create`. */
export interface AiRulesWriteResult {
  paths: string[];
  notes: string[];
}

/**
 * Plan and apply the AI instruction files through the same transaction used by
 * `devboiler add`, so a failure restores every file. Used by `create --ai`.
 */
export async function writeAiRulesFiles(
  projectRoot: string,
  tools: AiTool[],
  packageManager: PackageManager
): Promise<AiRulesWriteResult> {
  const snapshot = await createProjectSnapshot(projectRoot, packageManager);
  const plan = await buildAiRulesPlan(snapshot, tools);
  await applyPlan({ projectRoot, plan, packageManager });

  return {
    paths: [
      ...plan.creates.map((file) => file.path),
      ...plan.modifies.map((file) => file.path),
    ],
    notes: plan.notes,
  };
}
