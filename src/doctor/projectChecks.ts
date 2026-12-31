import fs from 'fs-extra';
import path from 'path';
import {
  AGENTS_PATH,
  AI_TOOL_FILES,
  AI_TOOL_IDS,
  TSCONFIG_CANDIDATES,
  createProjectSnapshot,
  detectAiTargets,
  planAiRulesFiles,
} from '../services/aiRules.js';
import {
  LOCKFILES,
  LOCKFILE_MANAGERS,
  VITE_CONFIG_CANDIDATES,
  detectPackageManager,
  findViteConfig,
  isViteReactProject,
  locateStylesheet,
  lockfileFor,
  mainImportsStylesheet,
  readPackageJson,
} from '../features/project.js';
import type { ViteConfigFile } from '../features/project.js';
import { findInstalledTailwindPackage } from '../features/tailwind.js';
import type { PackageJsonData } from '../features/types.js';
import type {
  AiTool,
  DoctorCheckStatus,
  DoctorFinding,
  PackageManager,
} from '../types/index.js';

/**
 * Project checks run by `devboiler doctor` inside a Vite + React project.
 *
 * Everything here is strictly read-only: files are read, nothing is written,
 * no package manager runs, no git command runs. When a config cannot be read
 * reliably the check reports `could-not-check` instead of guessing.
 */

/**
 * Stable ids of the five project checks. They are part of the `--json`
 * contract: the id always means the same check, whatever the status is.
 */
export const PROJECT_CHECK_IDS = {
  aiRulesOutdated: 'project.ai-rules-outdated',
  aiRulesMarkers: 'project.ai-rules-markers',
  lockfiles: 'project.lockfiles',
  tailwind: 'project.tailwind',
  alias: 'project.alias',
} as const;

/** The five checks, in report order, with their human labels. */
export const PROJECT_CHECKS: ReadonlyArray<{
  id: (typeof PROJECT_CHECK_IDS)[keyof typeof PROJECT_CHECK_IDS];
  name: string;
}> = [
  { id: PROJECT_CHECK_IDS.aiRulesOutdated, name: 'AI rules up to date' },
  { id: PROJECT_CHECK_IDS.aiRulesMarkers, name: 'AI rule markers' },
  { id: PROJECT_CHECK_IDS.lockfiles, name: 'Single lockfile' },
  { id: PROJECT_CHECK_IDS.tailwind, name: 'Tailwind wiring' },
  { id: PROJECT_CHECK_IDS.alias, name: 'Alias in sync' },
];

export type ProjectCheckId =
  (typeof PROJECT_CHECK_IDS)[keyof typeof PROJECT_CHECK_IDS];

/** Result of running the project checks. */
export interface ProjectCheckOutcome {
  /** False when the folder is not a Vite + React project. */
  isViteReactProject: boolean;
  /** Detected from the lockfiles; null outside a project. */
  packageManager: PackageManager | null;
  /** Exactly five findings, in `PROJECT_CHECKS` order. */
  findings: DoctorFinding[];
}

/**
 * Build a project finding. `details` and `fix` are omitted when empty so the
 * JSON payload stays free of `undefined` keys.
 */
function projectFinding(
  id: ProjectCheckId,
  status: DoctorCheckStatus,
  summary: string,
  extra: { details?: string[]; fix?: string } = {}
): DoctorFinding {
  const name = PROJECT_CHECKS.find((check) => check.id === id)?.name ?? id;
  const finding: DoctorFinding = { id, scope: 'project', status, name, summary };
  if (extra.details && extra.details.length > 0) {
    finding.details = extra.details;
  }
  if (extra.fix) {
    finding.fix = extra.fix;
  }
  return finding;
}

/** All five checks as `not-applicable`, for a folder that is not a project. */
function skippedFindings(summary: string): DoctorFinding[] {
  return PROJECT_CHECKS.map((check) =>
    projectFinding(check.id, 'not-applicable', summary)
  );
}

/**
 * Run the five project checks. The environment checks are not touched here;
 * the command adds them to the same report.
 *
 * A missing or unparsable package.json, or a package.json without react and
 * vite, means "not a Vite + React project": doctor then behaves exactly like
 * before 1.4.0 and only checks the machine.
 */
export async function runProjectChecks(
  root: string
): Promise<ProjectCheckOutcome> {
  const packageJson = await readPackageJson(root);
  if (packageJson === null || !isViteReactProject(packageJson.data)) {
    return {
      isViteReactProject: false,
      packageManager: null,
      findings: skippedFindings(
        'This folder is not a Vite + React project, so the project checks were skipped.'
      ),
    };
  }

  // Detection order is shared with `add`: first lockfile wins, npm fallback.
  let packageManager: PackageManager = 'npm';
  try {
    packageManager = await detectPackageManager(root);
  } catch {
    // Every check below either does not need the package manager or reports
    // its own unreadable state, so a failed detection is not fatal here.
  }

  const [aiRulesOutdated, aiRulesMarkers] = await aiRulesChecks(
    root,
    packageManager
  );

  const findings: DoctorFinding[] = [
    aiRulesOutdated,
    aiRulesMarkers,
    await lockfileCheck(root, packageJson.data),
    await tailwindCheck(root, packageJson.data),
    await aliasCheck(root, packageJson.data),
  ];

  return { isViteReactProject: true, packageManager, findings };
}

/** Instruction files whose managed block doctor can compare. */
const AI_FILE_TARGETS: Array<{ tool: AiTool; file: string }> =
  AI_TOOL_IDS.flatMap((tool) => {
    const file = AI_TOOL_FILES[tool];
    return file === null ? [] : [{ tool, file }];
  });

/** ` --tools a,b` for a refresh prompt, or an empty string. */
function toolsArgument(tools: AiTool[]): string {
  return tools.length === 0 ? '' : ` --tools ${tools.join(',')}`;
}

/**
 * Fix prompt for an out-of-date managed block: regenerate it, keep user text.
 */
function aiRulesRefreshFix(outdated: string[], tools: AiTool[]): string {
  return [
    `The devboiler-managed AI rules in this project are out of date: ${outdated.join(', ')}.`,
    '',
    'Refresh them without touching anything else:',
    `1. From the project root, run: npx devboiler add ai-rules${toolsArgument(tools)} --yes`,
    `2. Review the result with: git diff ${outdated.join(' ')}`,
    '3. Keep every line outside the <!-- devboiler:begin --> / <!-- devboiler:end --> markers exactly as it is. Only the block between those markers is generated and may change.',
    '4. Do not add dependencies, do not hand-edit lockfiles, and do not commit anything.',
  ].join('\n');
}

/** Fix prompt for broken markers: make exactly one begin/end pair, then refresh. */
function aiRulesMarkersFix(
  broken: Array<{ path: string; reason: string | null }>,
  tools: AiTool[]
): string {
  return [
    `The devboiler markers are broken in: ${broken
      .map((entry) => entry.path)
      .join(', ')}.`,
    '',
    'What is wrong:',
    ...broken.map(
      (entry) =>
        `- ${entry.path}: ${entry.reason ?? 'the marker pair is not unambiguous'}`
    ),
    '',
    'Fix the markers without deleting anything I wrote:',
    '1. Each file must contain exactly one `<!-- devboiler:begin -->` line, then the generated content, then exactly one `<!-- devboiler:end -->` line, with no duplicates and in that order.',
    '2. If a block was duplicated, remove the extra marker pair together with its duplicated generated text; keep my own sections.',
    '3. Do not move, reword or delete text outside the markers.',
    `4. Once exactly one begin/end pair is left, run \`npx devboiler add ai-rules${toolsArgument(tools)} --yes\` and confirm with \`git diff\` that only the managed block changed.`,
  ].join('\n');
}

/**
 * Checks 1 and 2: is the devboiler-managed block current, and are the markers
 * intact? Both come from one read-only plan of the instruction files — the
 * same code `devboiler add ai-rules` uses to decide what it would write.
 */
async function aiRulesChecks(
  root: string,
  packageManager: PackageManager
): Promise<[DoctorFinding, DoctorFinding]> {
  const outdatedId = PROJECT_CHECK_IDS.aiRulesOutdated;
  const markersId = PROJECT_CHECK_IDS.aiRulesMarkers;

  let snapshot: Awaited<ReturnType<typeof createProjectSnapshot>>;
  let targets: Awaited<ReturnType<typeof detectAiTargets>>;
  try {
    snapshot = await createProjectSnapshot(root, packageManager);
    targets = await detectAiTargets(snapshot);
  } catch (error) {
    const message = `The AI instruction files could not be read: ${errorMessage(
      error
    )}`;
    return [
      projectFinding(outdatedId, 'could-not-check', message),
      projectFinding(markersId, 'could-not-check', message),
    ];
  }

  if (targets.paths.length === 0) {
    const summary = `No AI instruction files were found, so there is no devboiler block to compare (looked for ${[
      AGENTS_PATH,
      ...AI_FILE_TARGETS.map((target) => target.file),
    ].join(', ')}).`;
    return [
      projectFinding(outdatedId, 'not-applicable', summary),
      projectFinding(markersId, 'not-applicable', summary),
    ];
  }

  const tools = targets.tools;
  const paths = targets.paths;

  let planned: Awaited<ReturnType<typeof planAiRulesFiles>>;
  try {
    planned = await planAiRulesFiles(snapshot, tools);
  } catch (error) {
    const message = errorMessage(error);
    return [
      projectFinding(
        outdatedId,
        'could-not-check',
        `The managed block could not be regenerated for comparison: ${message}`
      ),
      projectFinding(
        markersId,
        'could-not-check',
        `The devboiler markers could not be read: ${message}`
      ),
    ];
  }

  const targetFiles = planned.filter((file) => paths.includes(file.path));
  const outdated = targetFiles
    .filter((file) => file.mode === 'update')
    .map((file) => file.path);
  const broken = targetFiles
    .filter((file) => file.mode === 'skipped')
    .map((file) => ({ path: file.path, reason: file.reason }));
  const compared = targetFiles
    .filter((file) => file.mode === 'update' || file.mode === 'unchanged')
    .map((file) => file.path);
  const withoutBlock = targetFiles
    .filter((file) => file.mode === 'append')
    .map((file) => file.path);

  let outdatedFinding: DoctorFinding;
  if (outdated.length > 0) {
    outdatedFinding = projectFinding(
      outdatedId,
      'fail',
      `${outdated.join(', ')} ${
        outdated.length === 1 ? 'is' : 'are'
      } out of date with this project: the devboiler-managed block no longer matches its stack, scripts, folders or conventions.`,
      {
        details: [
          `Would change: ${outdated.join(', ')}`,
          'Text outside the devboiler markers is never touched; only the block between them is regenerated.',
        ],
        fix: aiRulesRefreshFix(outdated, tools),
      }
    );
  } else if (compared.length > 0) {
    outdatedFinding = projectFinding(
      outdatedId,
      'pass',
      `The devboiler-managed block matches the project in ${compared.join(', ')}.`
    );
  } else if (broken.length > 0) {
    outdatedFinding = projectFinding(
      outdatedId,
      'could-not-check',
      `The managed block cannot be compared while the markers are broken (${broken
        .map((entry) => entry.path)
        .join(', ')}).`
    );
  } else {
    outdatedFinding = projectFinding(
      outdatedId,
      'not-applicable',
      `No devboiler-managed block was found in ${
        withoutBlock.join(', ') || paths.join(', ')
      }, so there is nothing to compare.`
    );
  }

  let markersFinding: DoctorFinding;
  if (broken.length > 0) {
    markersFinding = projectFinding(
      markersId,
      'fail',
      `The devboiler markers are broken in ${broken
        .map((entry) => entry.path)
        .join(', ')}. Rewriting such a file is unsafe, so \`devboiler add ai-rules\` skips it.`,
      {
        details: broken.map(
          (entry) =>
            `${entry.path}: ${entry.reason ?? 'the marker pair is not unambiguous'}`
        ),
        fix: aiRulesMarkersFix(broken, tools),
      }
    );
  } else if (withoutBlock.length === paths.length) {
    markersFinding = projectFinding(
      markersId,
      'not-applicable',
      `No devboiler markers were found in ${paths.join(', ')}, so there is nothing to validate.`
    );
  } else {
    const checked = targetFiles
      .filter((file) => file.mode !== 'append')
      .map((file) => file.path);
    markersFinding = projectFinding(
      markersId,
      'pass',
      `${checked.join(', ')} contain exactly one begin/end marker pair.`
    );
  }

  return [outdatedFinding, markersFinding];
}

/** A `packageManager` field doctor can act on, with its raw value. */
interface DeclaredPackageManager {
  manager: PackageManager;
  /** The raw field value, e.g. `pnpm@9.1.0`. */
  declared: string;
}

/**
 * The managers devboiler supports, i.e. the names a `packageManager` field may
 * use with an optional `@version` suffix.
 */
const KNOWN_PACKAGE_MANAGERS: readonly PackageManager[] = [
  'npm',
  'pnpm',
  'yarn',
];

/**
 * The `packageManager` field of package.json (`"pnpm@9.1.0"`). It is the only
 * thing that declares which package manager a project wants.
 *
 * A missing field, a value that is not a string, and a manager devboiler does
 * not support all return null: there is then no declaration to act on, so the
 * caller asks the user instead of guessing.
 */
function declaredPackageManager(
  packageJson: PackageJsonData
): DeclaredPackageManager | null {
  const value = packageJson['packageManager'];
  if (typeof value !== 'string') {
    return null;
  }
  const declared = value.trim();
  const [name] = declared.split('@');
  const manager = KNOWN_PACKAGE_MANAGERS.find((known) => known === name);
  return manager === undefined ? null : { manager, declared };
}

/** `package-lock.json (npm)`: one lockfile with the manager that owns it. */
function lockfileLabel(file: string): string {
  const manager = LOCKFILE_MANAGERS.find(
    (entry) => entry.file === file
  )?.manager;
  return manager === undefined ? file : `${file} (${manager})`;
}

/**
 * Fix prompt for the lockfile conflict.
 *
 * The prompt never assumes a package manager from a lockfile: only the
 * `packageManager` field of package.json decides which lockfile stays. Without
 * that field the agent has to ask the user before it deletes any lockfile —
 * package-lock.json existing is not a decision the user made.
 */
function lockfileFix(
  found: string[],
  declared: DeclaredPackageManager | null,
  keep: string | null
): string {
  const header = `This project has more than one package manager lockfile: ${found.join(', ')}.`;

  if (declared === null) {
    return [
      header,
      '',
      'package.json has no "packageManager" field, so which package manager this project should use is not decided. Do not infer it from the lockfile names: having package-lock.json does not mean npm is the right choice.',
      '',
      'Before you delete anything:',
      '1. Ask me which package manager this project should use (npm, pnpm or yarn), and wait for my answer.',
      '2. Only then delete the lockfiles of the managers I did not choose:',
      ...found.map((file) => `   - ${lockfileLabel(file)}`),
      '3. Run `<the package manager I chose> install` once so its lockfile matches package.json.',
      '4. Record my choice as "packageManager": "<manager>@<version>" in package.json, so the next run does not have to ask again.',
      '5. Do not hand-edit lockfile contents, and do not add a second lockfile back.',
    ].join('\n');
  }

  const remove = found.filter((file) => file !== keep);
  const target =
    lockfileFor(declared.manager) ?? `${declared.manager} lockfile`;
  return [
    header,
    '',
    `package.json declares "packageManager": "${declared.declared}", so I want to use ${declared.manager}:`,
    keep === null
      ? '1. Delete the lockfiles that belong to the other package managers:'
      : `1. Keep ${keep} and delete the lockfiles that belong to the other package managers:`,
    ...remove.map((file) => `   - ${file}`),
    keep === null
      ? `2. Run \`${declared.manager} install\` once so ${target} is created from package.json.`
      : `2. Run \`${declared.manager} install\` once so ${keep} matches package.json.`,
    '3. Do not hand-edit lockfile contents, and do not add a second lockfile back.',
    `4. Do not switch package managers on your own: if ${declared.manager} is not what I want, ask me before changing anything.`,
  ].join('\n');
}

/**
 * Check 3: more than one package manager lockfile. `LOCKFILES` is the same
 * list `add` uses to pick the package manager, so doctor reports exactly the
 * files devboiler itself looks at.
 *
 * The row and its fix prompt name a package manager only when package.json
 * declares one with `packageManager`; doctor never infers it from the
 * lockfiles that happen to exist.
 */
async function lockfileCheck(
  root: string,
  packageJson: PackageJsonData
): Promise<DoctorFinding> {
  const id = PROJECT_CHECK_IDS.lockfiles;

  const found: string[] = [];
  try {
    for (const lockfile of LOCKFILES) {
      if (await fs.pathExists(path.join(root, lockfile))) {
        found.push(lockfile);
      }
    }
  } catch (error) {
    return projectFinding(
      id,
      'could-not-check',
      `The lockfiles could not be listed: ${errorMessage(error)}`
    );
  }

  const [onlyLockfile] = found;
  if (found.length === 0) {
    return projectFinding(
      id,
      'pass',
      'No package manager lockfile was found, so dependency versions have a single source of truth: package.json.'
    );
  }
  if (found.length === 1 && onlyLockfile) {
    return projectFinding(
      id,
      'pass',
      `${onlyLockfile} is the only package manager lockfile in this project.`
    );
  }

  const declared = declaredPackageManager(packageJson);
  const declaredLockfile =
    declared === null ? null : (lockfileFor(declared.manager) ?? null);
  const keep =
    declaredLockfile !== null && found.includes(declaredLockfile)
      ? declaredLockfile
      : null;

  const details = [`Lockfiles found: ${found.join(', ')}`];
  if (declared === null) {
    details.push(
      'package.json has no "packageManager" field, so doctor does not assume which package manager you want; the lockfiles alone are not a choice.'
    );
  } else {
    details.push(
      `package.json declares "packageManager": "${declared.declared}", so ${declared.manager} is the package manager this project wants.`
    );
  }

  return projectFinding(
    id,
    'fail',
    `${found.join(', ')} are all present. More than one package manager lockfile means two installers can disagree about which dependency versions the project uses.`,
    { details, fix: lockfileFix(found, declared, keep) }
  );
}

/** Config files that mean Tailwind is wired through PostCSS instead of Vite. */
const POSTCSS_CONFIG_CANDIDATES = [
  'postcss.config.js',
  'postcss.config.cjs',
  'postcss.config.mjs',
  'postcss.config.ts',
];

/** The v4 entry import, e.g. `@import "tailwindcss";`. */
const TAILWIND_CSS_IMPORT = /@import\s+["']tailwindcss["']/;

/** Fix prompt for Tailwind that is installed but not wired up. */
function tailwindFix(steps: string[]): string {
  return [
    'Tailwind CSS is installed in this project but not fully wired up.',
    '',
    'Do this, and nothing else:',
    ...steps.map((step, index) => `${index + 1}. ${step}`),
    `${steps.length + 1}. Do not create tailwind.config.js or postcss.config.js; Tailwind CSS v4 through the Vite plugin needs neither.`,
    `${steps.length + 2}. Run the build, then tell me if the generated CSS contains Tailwind utilities.`,
  ].join('\n');
}

/**
 * Check 4: Tailwind is installed, but the Vite plugin or the CSS import is
 * missing. PostCSS-based setups (Tailwind v3, or v4 through
 * `@tailwindcss/postcss`) are reported as not applicable rather than flagged.
 */
async function tailwindCheck(
  root: string,
  packageJson: PackageJsonData
): Promise<DoctorFinding> {
  const id = PROJECT_CHECK_IDS.tailwind;
  const installed = findInstalledTailwindPackage(packageJson);
  if (installed === undefined) {
    return projectFinding(
      id,
      'not-applicable',
      'Tailwind CSS is not installed in this project, so there is nothing to wire up.'
    );
  }

  const dependencies = allDependencies(packageJson);
  const hasVitePluginPackage = '@tailwindcss/vite' in dependencies;
  const tailwindMajor = leadingMajor(dependencies.tailwindcss);

  let postcssConfig: string | null;
  try {
    postcssConfig = await firstExisting(root, POSTCSS_CONFIG_CANDIDATES);
  } catch (error) {
    return projectFinding(
      id,
      'could-not-check',
      `The PostCSS config could not be read, so the Tailwind setup could not be identified: ${errorMessage(error)}`
    );
  }

  const usesPostcss =
    '@tailwindcss/postcss' in dependencies || postcssConfig !== null;
  if (
    !hasVitePluginPackage &&
    (usesPostcss || (tailwindMajor !== null && tailwindMajor < 4))
  ) {
    return projectFinding(
      id,
      'not-applicable',
      `Tailwind CSS ${
        tailwindMajor === null ? '' : `v${tailwindMajor} `
      }is installed through the PostCSS setup (${
        postcssConfig ?? '@tailwindcss/postcss'
      }), not @tailwindcss/vite, so the Vite-plugin wiring does not apply to this project.`
    );
  }

  let viteConfig: ViteConfigFile | null;
  let stylesheet: Awaited<ReturnType<typeof locateStylesheet>>;
  let mainImportsCss: boolean;
  try {
    viteConfig = await findViteConfig(root);
    stylesheet = await locateStylesheet(root);
    mainImportsCss = await mainImportsStylesheet(root);
  } catch (error) {
    return projectFinding(
      id,
      'could-not-check',
      `The Vite config or the entry stylesheet could not be read: ${errorMessage(error)}`
    );
  }

  const problems: string[] = [];
  const steps: string[] = [];

  if (viteConfig === null) {
    problems.push(
      `no Vite config was found (looked for ${VITE_CONFIG_CANDIDATES.join(', ')}), so @tailwindcss/vite is not registered`
    );
    steps.push(
      "In vite.config.ts (create it if it does not exist) add `import tailwindcss from '@tailwindcss/vite';` and register the plugin: `plugins: [tailwindcss(), react()]`."
    );
  } else if (!viteConfig.content.includes('@tailwindcss/vite')) {
    problems.push(`${viteConfig.path} does not register @tailwindcss/vite`);
    steps.push(
      `In ${viteConfig.path} add \`import tailwindcss from '@tailwindcss/vite';\` and register \`tailwindcss()\` first in the \`plugins\` array.`
    );
  }

  const hasCssImport =
    stylesheet.exists && TAILWIND_CSS_IMPORT.test(stylesheet.content);
  let cssUnverifiable = false;
  if (!hasCssImport) {
    if (mainImportsCss) {
      problems.push(`${stylesheet.path} does not import Tailwind CSS`);
      steps.push(
        `Add \`@import "tailwindcss";\` at the very top of ${stylesheet.path}.`
      );
    } else {
      cssUnverifiable = true;
    }
  }

  if (problems.length > 0) {
    const details = [...problems];
    if (cssUnverifiable) {
      details.push(
        `src/main.tsx does not import a stylesheet and ${
          stylesheet.exists
            ? `${stylesheet.path} has no @import "tailwindcss"`
            : 'no stylesheet was found'
        }, so the CSS side could not be confirmed`
      );
    }
    return projectFinding(
      id,
      'fail',
      `Tailwind CSS is installed (${installed}) but not fully wired up: ${problems.join('; ')}.`,
      { details, fix: tailwindFix(steps) }
    );
  }

  if (cssUnverifiable) {
    return projectFinding(
      id,
      'could-not-check',
      `The Vite plugin is registered in ${
        viteConfig?.path ?? 'the Vite config'
      }, but the entry stylesheet could not be confirmed: src/main.tsx does not import a stylesheet and ${
        stylesheet.exists
          ? `${stylesheet.path} contains no @import "tailwindcss"`
          : 'no stylesheet was found'
      }.`
    );
  }

  return projectFinding(
    id,
    'pass',
    `Tailwind CSS is installed, ${
      viteConfig?.path ?? 'the Vite config'
    } registers @tailwindcss/vite, and ${stylesheet.path} imports Tailwind CSS.`
  );
}

/** `"@/*": ["./src/*"]` inside compilerOptions.paths. */
const TS_ALIAS_PATTERN = /"@\/\*"\s*:/;

/** `'@': ...` in resolve.alias, or the array form `find: '@'`. */
const VITE_ALIAS_PATTERNS = [
  /['"]@['"]\s*:/,
  /find\s*:\s*['"]@['"]/,
];

/** Fix prompt for an alias that exists on only one side. */
function aliasFix(
  tsconfigPath: string,
  viteConfigPath: string | null,
  inTypescript: boolean
): string {
  const viteFile = viteConfigPath ?? 'vite.config.ts';
  return [
    `The \`@/\` import alias is configured in ${
      inTypescript ? tsconfigPath : viteFile
    } but missing in ${inTypescript ? viteFile : tsconfigPath}.`,
    '',
    'Keep both sides in sync so `import x from \'@/foo\'` type-checks and runs:',
    `${
      inTypescript
        ? `1. In ${viteFile} add \`import { fileURLToPath } from 'node:url';\` and \`resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } }\` to the config object.`
        : `1. In ${tsconfigPath} add \`"baseUrl": "."\` when it is missing and \`"paths": { "@/*": ["./src/*"] }\` to "compilerOptions".`
    }`,
    `2. Do not change the side that already works (${inTypescript ? tsconfigPath : viteFile}).`,
    '3. Run the build and a type-check, and report both results.',
  ].join('\n');
}

/**
 * Check 5: the `@/` alias is declared in TypeScript (tsconfig paths) or in
 * Vite (resolve.alias) but not in both.
 *
 * Only reported when both sides can be inspected: a project without a
 * tsconfig, or one that resolves the paths through `vite-tsconfig-paths`,
 * cannot have a mismatch here.
 */
async function aliasCheck(
  root: string,
  packageJson: PackageJsonData
): Promise<DoctorFinding> {
  const id = PROJECT_CHECK_IDS.alias;

  let tsconfigPath: string | null = null;
  let tsconfigContent: string | null = null;
  let viteConfig: ViteConfigFile | null = null;
  try {
    for (const candidate of TSCONFIG_CANDIDATES) {
      if (await fs.pathExists(path.join(root, candidate))) {
        tsconfigPath = candidate;
        tsconfigContent = await fs.readFile(
          path.join(root, candidate),
          'utf-8'
        );
        break;
      }
    }
    viteConfig = await findViteConfig(root);
  } catch (error) {
    return projectFinding(
      id,
      'could-not-check',
      `The TypeScript or Vite config could not be read reliably: ${errorMessage(error)}`
    );
  }

  const dependencies = allDependencies(packageJson);
  const viteContent = viteConfig?.content ?? '';
  const viaTsconfigPathsPlugin =
    'vite-tsconfig-paths' in dependencies ||
    viteContent.includes('vite-tsconfig-paths');

  if (viaTsconfigPathsPlugin && tsconfigPath !== null) {
    return projectFinding(
      id,
      'pass',
      `vite-tsconfig-paths is installed, so Vite reads the alias from ${tsconfigPath}; only one side has to declare it.`
    );
  }

  if (tsconfigPath === null) {
    return projectFinding(
      id,
      'not-applicable',
      'No tsconfig was found, so there is no TypeScript path mapping that could be out of sync with Vite.'
    );
  }

  const inTypescript =
    tsconfigContent !== null && TS_ALIAS_PATTERN.test(tsconfigContent);
  const inVite = VITE_ALIAS_PATTERNS.some((pattern) => pattern.test(viteContent));

  if (inTypescript && inVite) {
    return projectFinding(
      id,
      'pass',
      `The \`@/\` alias is declared in ${tsconfigPath} and in ${
        viteConfig?.path ?? 'the Vite config'
      }.`
    );
  }

  if (!inTypescript && !inVite) {
    return projectFinding(
      id,
      'pass',
      `The \`@/\` alias is not configured in ${tsconfigPath} or in ${
        viteConfig?.path ?? 'a Vite config'
      }, so there is nothing to keep in sync.`
    );
  }

  const summary = inTypescript
    ? `The \`@/\` alias is declared in ${tsconfigPath} but not in ${
        viteConfig?.path ??
        `any Vite config (looked for ${VITE_CONFIG_CANDIDATES.join(', ')})`
      }: type-checking resolves \`@/...\` but the Vite build does not.`
    : `The \`@/\` alias is declared in ${
        viteConfig?.path ?? 'the Vite config'
      } but not in ${tsconfigPath}: the bundler resolves \`@/...\` but TypeScript does not.`;

  return projectFinding(id, 'fail', summary, {
    details: [
      inTypescript
        ? `TypeScript: \`"@/*"\` found in ${tsconfigPath}`
        : `TypeScript: no \`"@/*"\` mapping in ${tsconfigPath}`,
      `Vite: ${
        inVite
          ? `\`'@'\` alias found in ${viteConfig?.path ?? 'the Vite config'}`
          : `no \`'@'\` alias in ${viteConfig?.path ?? 'any Vite config'}`
      }`,
    ],
    fix: aliasFix(tsconfigPath, viteConfig?.path ?? null, inTypescript),
  });
}

/** Runtime and development dependencies merged, development entries winning. */
function allDependencies(
  packageJson: PackageJsonData
): Record<string, string> {
  return {
    ...(packageJson.dependencies ?? {}),
    ...(packageJson.devDependencies ?? {}),
  };
}

/** Leading major of a semver range: `^4.1.0` → 4, `workspace:*` → null. */
function leadingMajor(range: string | undefined): number | null {
  if (!range) {
    return null;
  }
  const match = /^\D*(\d+)/.exec(range.trim());
  return match?.[1] ? Number.parseInt(match[1], 10) : null;
}

/** First project-relative path that exists, or null. */
async function firstExisting(
  root: string,
  candidates: string[]
): Promise<string | null> {
  for (const candidate of candidates) {
    if (await fs.pathExists(path.join(root, candidate))) {
      return candidate;
    }
  }
  return null;
}

/** Human-readable message for an unknown thrown value. */
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
