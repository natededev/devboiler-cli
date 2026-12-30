# DevBoiler CLI — Core Architecture & Command Manifest 📘

This document is the source of truth for the internal mechanics, command patterns, and system lifecycle requirements of the DevBoiler CLI project toolchain. It reflects the code as of v1.2.0.

---

## 1. Global Lifecycle & Architecture Blueprint

DevBoiler operates as a zero-bloat, programmatic orchestration framework. Instead of relying on static template folders that degrade over time, it executes an atomic pipeline:

1. User input via CLI arguments, feature flags, or interactive prompts (all validated through Zod schemas)
2. Native upstream scaffolding via a pinned `create-vite` release (React + Vite + TypeScript; `DEVBOILER_CREATE_VITE` overrides the selector for testing)
3. Programmatic de-bloating and feature injection
4. Dependency installation (skippable via `--skip-install`, which instead resolves feature package versions via `npm view` and records them in package.json) and clean exit

### Critical Architectural Guardrails

- **NodeNext Compliance:** every internal module uses strict ESM relative imports appended with explicit `.js` extensions; the package ships as ESM.
- **Error Rollback Gate:** if any lifecycle step throws (a spawned command exits non-zero or a file operation fails), the target directory is swept clear via `fs.remove()` before the process exits, preventing directory contamination. Interrupt signals get the same treatment: SIGINT/SIGTERM terminate every tracked child process, sweep the target directory, print a cancellation message, and exit with code 130.
- **Runtime asset resolution:** the bundled logo is located relative to the compiled output (`dist/`) via `import.meta.url`, so it resolves both inside the repository and from an installed copy of the npm package (`assets/devboiler.svg`).

---

## 2. Command Reference Registry

### `devboiler doctor [--json]`

**Description:** Validates host machine prerequisites (`--json` for a machine-readable report) and, inside a Vite + React project, runs five read-only project checks.

- **Execution Protocol:** all system binary queries run concurrently via asynchronous `Promise.all` handlers; each result is mapped to a report row `{ id, scope, status, name, summary }`.
- **Cross-Platform Mapping:** binaries are located with `where` on Windows and `which` on Unix/macOS.
- **Evaluated System Layers:**
  | Metric | Requirement | Failure Action |
  |---|---|---|
  | Node.js runtime | `>= 22.18.0` | Mandatory (`fail`). |
  | Git installation | Globally discoverable | Optional (`warn`). Soft warning with install URL. |
  | `npm` binary | Globally discoverable | Mandatory (`fail`). |
  | `pnpm` binary | Optional | Soft warning with install URL. |
  | `yarn` binary | Optional | Soft warning with install URL. |

- Missing package managers are reported with their real install URLs: `https://pnpm.io/installation` (pnpm), `https://yarnpkg.com` (yarn), `https://www.npmjs.com` (npm).
- **Project checks** (`src/doctor/projectChecks.ts`, only when `package.json` lists `react` and `vite`): managed `AGENTS.md`/tool block outdated, broken devboiler markers, more than one package-manager lockfile, Tailwind installed without the Vite plugin or the CSS import, and the `@/` alias declared in only one of tsconfig/Vite. Every finding carries a plain summary, optional `details` and a ready-to-paste `fix` prompt; doctor never writes anything.
- **Lockfile prompt:** the manager is taken from the `packageManager` field of `package.json` only. With it, the prompt keeps that lockfile; without it, the prompt asks the agent to ask the user which package manager to use before deleting any lockfile. A lockfile that exists is never read as a choice.
- **Statuses:** `pass`, `warn`, `fail`, `could-not-check` (a config could not be read, so doctor does not guess), `not-applicable` (nothing to check). Exit code `1` when any check is `fail`, `0` otherwise. The closing line comes from `projectVerdict()` and says `N of M project checks could not be checked` whenever one is `could-not-check` — an unverified check is never reported as a pass.
- **`--json`** prints the report (`schemaVersion`, `project`, `checks[]`, `summary`, optional `error`) as JSON and nothing else on stdout; the banner, spinner and colours are skipped in that mode.

### `devboiler create [name]`

**Description:** Directs the upstream generation, structural de-bloating, and modular enrichment of a modern React + Vite + TypeScript web stack.

- **Input Modality Resolution Engine (strict order):**
  1. *Project name:* the CLI argument is validated and used as-is; when absent, an interactive prompt with live Zod validation appears.
  2. *Package manager:* the `-p/--package-manager` flag applies in every mode. Any headless run (`--yes` or an `--add-*` flag) defaults to npm when the flag was not provided; the select prompt only appears in fully interactive runs. Invalid values fail fast through the Zod schema before any prompting.
  3. *Features:* `--yes` or any `--add-*` flag makes the run headless — the four flags map directly to the feature set and unspecified features default to false. With zero flags, each feature toggle is prompted interactively. `--yes` additionally requires a project name and exits with a clear error when it is missing.
- **Flags:** `--add-tailwind`, `--add-zustand`, `--add-react-router`, `--add-eslint-prettier`, `--ai [tools]`, `--skip-install`, `--yes`/`-y`, `-p, --package-manager <npm|pnpm|yarn>`. There is no `--template` option.
- **AI-ready projects (`--ai [tools]`):** runs last, after features and installation, so `AGENTS.md` describes the finished project. `--ai` alone selects the default tool (Claude); `--ai claude,cursor` selects specific tools; `all` expands to every target. Interactive runs ask one “Generate AI assistant rules?” question plus a tool multi-select instead. `--yes` without `--ai` generates no AI files.
- **Rollback:** any thrown error sweeps the target directory before exit; SIGINT/SIGTERM get the same treatment (tracked child processes are terminated first), exiting with code 130.

### `devboiler add <feature>`

**Description:** Layers a single feature onto an existing Vite + React + TypeScript project, safely.

- **Project gate:** the current folder must contain a readable `package.json` listing `react` and `vite` (dependencies or devDependencies); anything else exits 1 with "Run this inside a Vite + React project".
- **Package manager:** detected from `package-lock.json`, then `pnpm-lock.yaml`, then `yarn.lock`, falling back to npm. `-p, --package-manager` overrides the detection and is validated by `packageManagerSchema`.
- **Feature registry:** `tailwind`, `zustand`, `react-router`, `eslint-prettier`. A missing or unknown id prints the registry and exits 1.
- **plan() then apply():** every feature exposes `detect(project)` and `plan(project)`. `plan()` is read-only and returns `packages` (with a `dev` flag), `creates` (path + content), `modifies` (path + before + after), and `notes` (manual steps). The preview is built entirely from that plan.
- **Preview:** packages grouped by dependencies/devDependencies, files to create, and a line-level unified diff for every modified file (`src/features/diff.ts`). `--dry-run` exits 0 after the preview without writing or installing.
- **Confirmation:** "Apply these changes? (y/N)" defaults to No; `--yes` / `-y` skips it. Inside a git repository with uncommitted changes, the CLI warns and asks first (default No); `--force` or `--yes` skips that question. Outside a git repository it warns that changes cannot be undone via git.
- **Already present:** `detect()` checks package.json entries, the Vite plugin, and generated files; a present feature prints a concrete reason and exits 0 without changes.
- **Transactional apply:** `FileTransaction` snapshots every planned file plus `package.json` and the lockfiles before the first write. Any failure (including the install) restores the snapshots, deletes files the run created (and prunes empty directories), then exits 1. SIGINT/SIGTERM do the same and exit 130.
- **Conservative edits:** Tailwind skips `vite.config.ts` when the `plugins: [...]` shape is not recognized and prints the exact lines; ESLint configs without `export default` are never rewritten; `react-router` never touches `App.tsx` or `main.tsx`; an existing file is never overwritten.
- **`--skip-install`:** packages are not installed; their latest versions are resolved via `npm view` and recorded in the correct package.json section, matching the create flow.
- **`ai-rules` feature:** `--tools` accepts `claude`, `gemini`, `copilot`, `cline`, `cursor`, or `all`. `detect()` plans the files and reports "already present" only when the managed content is current. `plan()` creates missing files and modifies existing ones through the managed-block rules below; `cursor` adds no file and is reported in the notes. Without `--tools` and `--yes`, a multi-select prompt picks the tools; with `--yes` the default is Claude. If every target is skipped because of broken markers, the command exits non-zero; partial skips keep exit 0 and print warnings.
- **Managed block:** every generated file wraps its facts in `<!-- devboiler:begin -->` / `<!-- devboiler:end -->`. The user-owned part (the `AGENTS.md` title, intro, and Project overview placeholder, plus each tool file's intro) is written only when the file is created and stays outside the markers. Re-runs replace only the marked region; a file without markers gets the block appended; identical content produces no diff. Broken markers — only one of the pair, duplicated blocks, or reversed order — make the file `skipped`: it is left byte-identical, the plan carries a warning, and `--yes`/`--force` do not override it. Blocks use the file's dominant line ending (CRLF stays CRLF).
- **Auto-refresh:** after planning any other feature, `runAdd` overlays the pending plan (packages and file contents) onto a project snapshot and regenerates every existing managed block (`AGENTS.md` and the tool files) from the projected state, then merges them into the same preview, confirmation, transaction, and rollback. Files without a managed block are untouched, nothing is created, and broken markers mean a warning instead of a refresh.

---

## 3. Core Service Engine Specifications

### `ViteService.ts`

- **Execution:** spawns a pinned `create-vite` release (`<name> --template react-ts --no-interactive`) directly, never the `npm create` wrapper (whose install/dev-server prompts can stall the CLI). Per package manager: `npx --yes` (npm), `pnpm dlx` (pnpm), `yarn dlx` (yarn 2+), and `npx --yes` on Yarn 1 (whose versioned `yarn create` shim cannot execute). `DEVBOILER_CREATE_VITE` overrides the pinned selector. When the ESLint + Prettier feature is requested, `--eslint` is appended so the flat-config variant of the template is scaffolded (newer create-vite releases otherwise default to Oxlint; older releases ignore the flag harmlessly).
- **De-bloating Subroutine:** once the scaffold lands, it deletes `src/App.css`, purges the template's leftover default assets (`public/vite.svg`, `public/icons.svg`, `src/assets/` — each guarded by an existence check because create-vite defaults shift between releases), empties `src/index.css`, and rewrites `src/App.tsx` into a pristine, blank functional container.
- **Rebrand Subroutine:** removes the template's favicon `<link>` from `index.html`, inserts one pointing at `/favicon.svg`, and sets the document title to `DevBoiler | <project>`.

### `FeatureService.ts`

The dynamic injection processor. Instead of overriding files blindly, it layers features on demand via programmatic string and file-system manipulation.

- **Favicon Asset Pipeline:** reads the standalone `assets/devboiler.svg` bundled inside the CLI package at runtime and writes it to the scaffolded project's `public/favicon.svg`.
- **Alias Wiring:** patches the `"@/*"` path mapping into `tsconfig.app.json` (root `tsconfig.json` fallback for older templates) via raw-text replacement, and injects `resolve.alias` into `vite.config.ts` using `fileURLToPath` (vite configs run in ESM mode where `__dirname` is unavailable).
- **Native Tailwind v4 Engine:** installs `tailwindcss` and the native compiler plugin `@tailwindcss/vite` into `devDependencies`, then unshifts `tailwindcss()` directly into the `plugins: [...]` array of the generated `vite.config.ts` — eliminating `postcss.config.js` and `tailwind.config.js` entirely — and sets `src/index.css` to `@import "tailwindcss";`.
- **ESLint + Prettier Integration:** preserves the upstream flat config by moving it to `eslint.config.base.js` and re-exporting it from a new `eslint.config.js` with `eslint-config-prettier` appended; writes a `.prettierrc`; and appends a `format: prettier --write .` script to the generated `package.json` so the printed `npm run format` advice is real.

### `PackageManagerService.ts`

Spawns package manager commands with `stdio: 'inherit'` through cross-spawn (no shell), registering every child in the tracked-children registry so interrupts terminate the whole tree: `install(cwd)` for dependency installation, and `addPackages(packages, cwd, dev)` for feature adds (`npm install [-D]` / `pnpm add [-D]` / `yarn add [-D]`). When `--skip-install` is active, `FeatureService.installOrRecord()` replaces installs with registry lookups (`npm view <pkg> version`) that record `^<version>` entries in package.json.

### Feature registry (`src/features/`)

The `add` command's planning layer. Nothing here writes to disk until `apply.ts` runs.

- **`types.ts`** — `FeaturePlan` (packages / creates / modifies / notes), `FeatureDefinition` (`id`, `label`, `summary`, `detect()`, `plan()`), `ProjectContext` (root, package manager, parsed + raw package.json).
- **`project.ts`** — lockfile-based package manager detection, the Vite + React gate, entry-stylesheet discovery (`src/main.tsx` imports first, then an existing `src/index.css`), and git probes (`rev-parse`, `status --porcelain`).
- **`tailwind.ts`** — plans the two dev packages, a `plugins: [...]` patch for `vite.config.ts`, and a prepended `@import "tailwindcss";`; skips unrecognized configs and emits manual steps.
- **`zustand.ts`** — plans the runtime package and `src/store/counterStore.ts` when missing.
- **`react-router.ts`** — plans `react-router-dom` and a standalone `src/router.tsx`; prints the two imports needed to mount it and never edits `App.tsx` / `main.tsx`.
- **`eslint-prettier.ts`** — plans the two dev packages, `.prettierrc`, the `format` script, and a Prettier wrapper around an existing flat config (original preserved as `eslint.config.base.<ext>`); unreadable configs are left alone with instructions.
- **`ai-rules.ts`** — plans `AGENTS.md` plus the selected tool files through `src/services/aiRules.ts`; also exports `writeAiRulesFiles()` for the final `create --ai` step. Detection reports the feature as present only when the managed content already matches.
- **`src/services/aiRules.ts`** — tool targets, managed-block helpers, project snapshots/overlays, fact collection, AGENTS.md/tool content generators, `planAgentsRefresh()`, and `mergePlans()`. All file reads go through a snapshot so the create flow, the add flow, and auto-refresh share one implementation.
- **`diff.ts`** — LCS line diff with unified hunk headers and chalk colors.
- **`apply.ts`** — `FileTransaction` (snapshots, rollback, commit) and `applyPlan()` (creates → modifies → install/record, rollback on error); the installer and recorder are injectable for tests.
- **`runAdd.ts`** — the testable orchestration used by the command: project gate, git safety, presence check, preview, confirmation, apply. It never calls `process.exit`.

### `snippets.ts` / `dependencyRecorder.ts`

Shared generators (`addImportToSource`, Tailwind CSS import, counter store, Prettier config, ESLint configs) and the `--skip-install` version recorder (`resolveLatestVersion`, `recordPackageVersions`, `addFormatScript`) extracted from `FeatureService`. `FeatureService` delegates to them, so the `create` output is byte-identical to v1.0.x, and `add` reuses the same strings.
