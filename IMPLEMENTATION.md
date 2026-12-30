# DevBoiler CLI — Implementation Documentation

## Overview

DevBoiler is a zero-bloat project scaffolding CLI for React + Vite + TypeScript. It bootstraps projects via the official `create-vite` tooling and then applies progressive enhancement features on top of a de-bloated base.

> This document reflects the code as of v1.3.1.

## Core Philosophy

1. **Upstream-first:** DevBoiler shells out to a pinned `create-vite` release (React + TypeScript template) so the generated output tracks known-good Vite defaults instead of whatever `@latest` points at that day. `DEVBOILER_CREATE_VITE` overrides the selector for testing.

2. **Bloat-free baseline:** immediately after scaffolding, DevBoiler strips default styling and demo assets, empties `index.css`, replaces `App.tsx` with a minimal starter, and rebrands `index.html` with a DevBoiler favicon + project title.

3. **Progressive composition:** features are layered on demand, not baked as template permutations. A single base project receives Tailwind CSS v4, Zustand, React Router, and/or ESLint + Prettier via feature flags.

4. **Service architecture:** business logic lives in small service classes with single responsibilities.

## Project Structure

```
devboiler-cli/
├── assets/
│   └── devboiler.svg             # Logo shipped in the npm package (favicon source)
├── bin/
│   └── devboiler.js              # Executable entry point (imports dist/index.js)
├── src/
│   ├── index.ts                  # Commander.js CLI setup
│   ├── commands/
│   │   ├── index.ts              # Barrel export
│   │   ├── create.ts             # `create` command orchestration
│   │   ├── add.ts                # `add` command wiring (flags, exit codes, Ctrl+C)
│   │   └── doctor.ts             # `doctor` command wiring (environment + project report)
│   ├── doctor/
│   │   ├── index.ts              # Barrel export
│   │   ├── projectChecks.ts      # The five read-only project checks + fix prompts
│   │   ├── projectChecks.test.ts # Offline project-check tests
│   │   ├── report.ts             # Report assembly, status counts, exit code
│   │   └── report.test.ts        # Offline report tests
│   ├── docs/
│   │   └── MANIFEST.md           # Internal architecture manifest
│   ├── features/
│   │   ├── index.ts              # Registry + barrel export
│   │   ├── types.ts              # FeaturePlan / FeatureDefinition / ProjectContext
│   │   ├── project.ts            # Project, lockfile, stylesheet, and git detection
│   │   ├── tailwind.ts           # Tailwind CSS plan
│   │   ├── zustand.ts            # Zustand plan
│   │   ├── react-router.ts       # React Router plan
│   │   ├── eslint-prettier.ts    # ESLint + Prettier plan
│   │   ├── ai-rules.ts           # AI instruction files plan (add + create --ai)
│   │   ├── diff.ts               # Unified diff renderer
│   │   ├── apply.ts              # FileTransaction + applyPlan (rollback)
│   │   ├── runAdd.ts             # Testable add orchestration (+ AGENTS.md refresh)
│   │   ├── features.test.ts      # Offline feature tests
│   │   └── ai-rules.test.ts      # Offline AI-rules tests
│   ├── schemas/
│   │   └── index.ts              # Zod validation schemas
│   ├── services/
│   │   ├── index.ts              # Barrel export
│   │   ├── ViteService.ts        # Scaffolds via create-vite
│   │   ├── FeatureService.ts     # Cleanup + feature injection
│   │   ├── PackageManagerService.ts # Package installation
│   │   ├── snippets.ts           # Shared generators (create + add)
│   │   ├── aiRules.ts            # AI rule detection, generation, managed blocks
│   │   └── dependencyRecorder.ts # --skip-install version recording
│   ├── types/
│   │   └── index.ts              # TypeScript type definitions
│   └── utils/
│       ├── index.ts              # Barrel export
│       ├── logger.ts             # Chalk-based logging
│       ├── childProcesses.ts     # Tracked child processes (interrupt cleanup)
│       └── spinner.ts            # ora spinner wrapper
├── .eslintrc.cjs                 # ESLint config for the CLI's own source
├── .gitignore
├── .prettierrc.json
├── CHANGELOG.md
├── IMPLEMENTATION.md             # This file
├── LICENSE
├── README.md
├── package.json
├── tsconfig.json
└── tsconfig.typecheck.json       # Type-check including tests (noEmit)
```

## CLI Entry Point (`src/index.ts`)

Sets up Commander.js with:
- Program name `devboiler`, version read from `package.json`
- The `create`, `add`, and `doctor` commands
- Help text with usage examples
- Auto-displays help when no arguments are provided

## Add Command (`src/commands/add.ts`)

### Command Options

| Flag | Description | Default |
|------|-------------|---------|
| `[feature]` | `tailwind`, `zustand`, `react-router`, `eslint-prettier`, or `ai-rules` | Listed with exit code 1 when missing/unknown |
| `--yes`, `-y` | Apply without confirmation and skip the uncommitted-changes question | `false` |
| `--dry-run` | Print the preview, then exit 0 without writing or installing | `false` |
| `-p, --package-manager <manager>` | npm, pnpm, or yarn | Detected from the lockfile, npm fallback |
| `--skip-install` | Record the latest package versions in package.json instead of installing | `false` |
| `--force` | Skip the uncommitted-changes confirmation | `false` |
| `--tools <list>` | For `ai-rules`: `claude`, `gemini`, `copilot`, `cline`, `cursor`, `all` | Prompted interactively; Claude when `--yes` |

The command itself stays thin: argument parsing, `packageManagerSchema` validation, the `FileTransaction` wiring for interrupts, and exit codes. The workflow lives in `runAdd()`:

1. **Project gate** — readable `package.json` listing `react` and `vite`; otherwise exit 1 with "Run this inside a Vite + React project".
2. **Git safety** — a repo with uncommitted changes warns and asks (default No) unless `--force`/`--yes`; a non-git folder warns once.
3. **Presence** — `feature.detect()` returns a concrete reason; a present feature exits 0 without changes.
4. **Plan** — `feature.plan()` returns packages, files to create, files to modify (before/after), and notes. Nothing is written.
5. **Preview** — packages grouped by section, files to create, a colored unified diff per modified file, then manual notes. `--dry-run` stops here.
6. **Apply** — `applyPlan()` snapshots the planned files plus `package.json` and lockfiles, creates files, verifies the `before` content of modifies, then installs runtime packages, then dev packages (or records versions with `--skip-install`). Any failure restores the snapshots and re-throws; the command exits 1 with a clear message. SIGINT/SIGTERM roll back the same way and exit 130.

Feature rules are deliberately conservative:

- `tailwind` — devDependencies `tailwindcss` + `@tailwindcss/vite`; patches the `plugins: [...]` array and prepends `@import "tailwindcss";` to the stylesheet imported by `src/main.tsx`. An unrecognized Vite config is skipped with exact manual lines; when no stylesheet is imported, `src/index.css` is created and the missing import is printed.
- `zustand` — `zustand` dependency plus `src/store/counterStore.ts` only when missing.
- `react-router` — `react-router-dom` dependency plus `src/router.tsx` (a small `createBrowserRouter` example). `App.tsx`/`main.tsx` are never modified; the two wiring imports are printed.
- `eslint-prettier` — devDependencies `prettier` + `eslint-config-prettier`; `.prettierrc` when no Prettier config exists; the `format` script; a flat config is preserved as `eslint.config.base.<ext>` and re-exported with `eslint-config-prettier`. A config without `export default` (or with an existing base file) is left untouched with instructions.
- `ai-rules` — `AGENTS.md` plus `CLAUDE.md` (`@AGENTS.md` import), `GEMINI.md` (`@AGENTS.md` import), `.github/copilot-instructions.md` (summary + pointer), and/or `.clinerules/devboiler.md` (same managed content). `cursor` adds no file. Content is generated from package.json, tsconfig, and the file tree; see the AI rules section below. When another feature is added and `AGENTS.md` already has a managed block, `runAdd()` regenerates it against the projected post-apply project and merges it into the same plan.

## Create Command (`src/commands/create.ts`)

### Command Options

| Flag | Description | Default |
|------|-------------|---------|
| `[name]` | Project name | Required or prompted |
| `-p, --package-manager <manager>` | npm, pnpm, or yarn | `npm` in headless runs; prompted otherwise |
| `--yes`, `-y` | Skip every prompt non-interactively (npm by default, no features unless `--add-*` flags are set) | `false` |
| `--skip-install` | Skip all installs; feature package versions are recorded in package.json instead | `false` |
| `--add-tailwind` | Add Tailwind CSS v4 | `false` |
| `--add-zustand` | Add Zustand | `false` |
| `--add-react-router` | Add React Router | `false` |
| `--add-eslint-prettier` | Add ESLint + Prettier | `false` |
| `--ai [tools]` | Generate AI assistant rules (`AGENTS.md` + tool files; comma-separated list or `all`) | `false` (no AI files) |

There is intentionally no `--template` option: React + Vite + TypeScript is the fixed stack.

### Input Resolution

1. **Project name** — taken from the argument, or prompted with live Zod validation. With `--yes` there are no prompts: a missing name exits with a clear error.
2. **Package manager** — the `-p/--package-manager` flag applies in every mode. Any headless run (`--yes` or an `--add-*` flag) defaults to npm; the prompt only appears in fully interactive runs. An invalid value fails fast through `packageManagerSchema` before any prompts.
3. **Features** — `--yes` or any `--add-*` flag makes the run headless: the four flags map directly to the feature set and unspecified ones default to `false` (`--yes` alone produces a zero-feature baseline). With no flags at all, DevBoiler prompts for each feature toggle.
4. **AI rules** — `--ai` alone selects the default tools (Claude); `--ai claude,gemini` selects specific tools; `--ai all` selects every target. When `--ai` is absent, interactive runs ask one “Generate AI assistant rules?” question followed by a tool multi-select, while `--yes` generates no AI files. `aiTools` is carried on `ProjectConfig` and `null` means “no AI files”.

The resolved inputs are re-validated through `createOptionsSchema` before scaffolding starts.

### Workflow Steps

```
Step 1: Scaffolding React + Vite + TypeScript project
  → ViteService.scaffold(name, { eslint: addEslintPrettier })

Step 2: Configuring project
  → FeatureService.cleanupBaseTemplate()        (purge demo content + rebrand)
  → FeatureService.configurePathAliases()       (@/ import alias)
  → FeatureService.enableStrictMode()           (TypeScript strict mode)

Step 3: Adding features (printed only when at least one feature is enabled)
  → FeatureService.addTailwind()                (if --add-tailwind)
  → FeatureService.addZustand()                 (if --add-zustand)
  → FeatureService.addReactRouter[WithZustand]  (if --add-react-router)
  → FeatureService.addEslintPrettier()          (if --add-eslint-prettier)

Final step: Installing dependencies (omitted with --skip-install, which instead
records feature package versions via npm view and prints the install command)
  → PackageManagerService.install()

Last step: Generating AI assistant rules (only when --ai / the prompt selected tools)
  → writeAiRulesFiles()  (same plan/apply/rollback machinery as `add`)

Progress step numbers are computed dynamically from the enabled features, the
install step, and the AI rules step.
```

### Error Rollback

If any step throws (a spawned command exits non-zero or a file operation fails), the command's `catch` block removes the partially created project directory and prints a readable error — generated projects never end up half-configured. `ZodError`s are rendered as readable validation messages. Interrupt signals are covered as well: `SIGINT`/`SIGTERM` handlers kill every tracked child process, remove the partially created directory (only if this run created it), print a cancellation message, and exit with code 130.

## ViteService (`src/services/ViteService.ts`)

Scaffolds the base project by spawning a pinned `create-vite` release directly, bypassing the `npm create` wrapper (whose install/dev-server prompts can hang the CLI). `PINNED_CREATE_VITE_VERSION` is `9.4.2` — the React 19 + Vite 8 template line (ESLint 10 when `--eslint` is passed). DevBoiler requires Node.js >= 22.18.0 (its own `engines.node` and startup check; the upstream release itself allows `^20.19.0 || >=22.12.0`, and the floor comes from ESLint 10's dependency tree — see “Node.js Baseline” below); `DEVBOILER_CREATE_VITE` overrides the selector (any version or dist-tag) for testing. Every scaffold logs the exact selector (`Scaffolding with create-vite@<version>`).

`DEVBOILER_CREATE_VITE` is validated before a command is built: only a plain version (`9.4.2`, `v9.4.2`, `9.4.2-beta.1`) or an npm dist-tag (`latest`, `next`, `beta`) is accepted. Ranges, npm specs, paths, and values containing spaces or shell metacharacters are rejected with a clear error, and `create` checks the selector before its first prompt.

Every command (`create-vite`, `yarn --version`, package-manager installs, the `where`/`which` probes, `npm view`, `taskkill`) is spawned through `cross-spawn` with no `shell` option. cross-spawn resolves the Windows `.cmd` shims itself, so project paths and names containing spaces survive intact and Node never emits the DEP0190 warning about passing args to a child process with `shell: true`.

| Package manager | Command |
|-----------------|---------|
| npm | `npx --yes create-vite@<pinned> <name> --template react-ts --no-interactive [--eslint]` |
| pnpm | `pnpm dlx create-vite@<pinned> <name> --template react-ts --no-interactive [--eslint]` |
| yarn >= 2 | `yarn dlx create-vite@<pinned> <name> --template react-ts --no-interactive [--eslint]` |
| yarn 1 | `npx --yes create-vite@<pinned> <name> --template react-ts --no-interactive [--eslint]` |

- Yarn 1's `yarn create <pkg>@<version>` installs the right version but then tries to run a binary named after the spec, so it cannot run a pinned starter kit. DevBoiler detects the Yarn major (`yarn --version`) and uses npx for scaffolding on Yarn 1, printing a note; dependencies are still installed with yarn.
- `--no-interactive` prevents create-vite from prompting to install dependencies or start the dev server; DevBoiler owns installation and configuration afterwards.
- `--eslint` is passed only when the ESLint + Prettier feature is requested, so the template ships a flat `eslint.config.js` (newer create-vite releases otherwise default to Oxlint for React templates). Older create-vite releases ignore the flag harmlessly.
- Spawned with `stdio: 'inherit'` (through cross-spawn, never a shell) so output flows to the user's terminal.

## FeatureService (`src/services/FeatureService.ts`)

The core service for everything that happens after scaffolding. Snippet generation is programmatic (string templates in code) rather than static template files.

### `cleanupBaseTemplate()`
- Deletes `src/App.css` and the leftover template assets `public/vite.svg`, `public/icons.svg`, and `src/assets/` — each only when present, since create-vite's defaults shift between releases.
- Empties `src/index.css`.
- Replaces `src/App.tsx` with a minimal starter.
- Reads the bundled `assets/devboiler.svg` (resolved relative to the compiled file, so it works both in-repo and from a registry install) and writes it to `public/favicon.svg`.
- Rewrites `index.html`: removes the template's favicon `<link>`, inserts one pointing at `/favicon.svg`, and sets the title to `DevBoiler | <project>`.

### `configurePathAliases()`
- Patches the `"@/*"` path mapping into `tsconfig.app.json` (falling back to the root `tsconfig.json` for older templates) via a raw-text replace, since tsconfig files may contain comments.
- Adds `resolve.alias` (`'@' → ./src`) into `vite.config.ts` using `fileURLToPath(new URL(...))`, because Vite configs run in ESM mode where `__dirname` doesn't exist. Skipped when `resolve:` is already configured.

### `enableStrictMode()`
- Ensures `"strict": true` in `tsconfig.app.json` (falling back to the root `tsconfig.json`) during `create`, patching the raw text so comments and formatting survive. An explicit `"strict": false` is flipped to true; a missing key is inserted right after `compilerOptions: {`.
- Only `create` calls this. `devboiler add` never rewrites an existing project's tsconfig.

### `addTailwind()` — Tailwind CSS v4
- Installs `tailwindcss` + `@tailwindcss/vite` into `devDependencies` (the native Vite plugin — no PostCSS pipeline, no `tailwind.config.js`, no `postcss.config.js`).
- Programmatically injects `import tailwindcss from '@tailwindcss/vite'` and prepends `tailwindcss()` to the `plugins:` array of `vite.config.ts`.
- Overwrites `src/index.css` with `@import "tailwindcss";`.

### `addZustand()`
- Installs `zustand` (into `dependencies`).
- Creates `src/store/counterStore.ts` — a typed example store (count/increment/decrement/reset).

### `addReactRouter()` / `addReactRouterWithZustand()`
- Installs `react-router-dom` (into `dependencies`).
- Replaces `App.tsx` with a two-route dashboard (`/` and `/architecture`) styled with Tailwind classes when Tailwind is enabled, or clean classless HTML otherwise. When Zustand is also active, the composable layout wires the counter store across both routes (imported via `@/store/counterStore`).

### `addEslintPrettier()`
- The scaffold step has already produced create-vite's ESLint variant, so an upstream flat `eslint.config.js` exists.
- Installs only `prettier` and `eslint-config-prettier` as dev packages — upstream lint rules are preserved.
- Moves the upstream config to `eslint.config.base.js` and writes a new `eslint.config.js` that re-exports the base config with `eslint-config-prettier` appended (ESLint handles code quality; Prettier owns formatting).
- A defensive fallback generates the standard create-vite flat config (and installs its stack) when the template shipped without one.
- Writes `.prettierrc` (single quotes, ES5 trailing commas, 80-char width, LF, etc.).
- Adds a `"format": "prettier --write ."` script to the generated `package.json` so the `npm run format` hint printed after scaffolding refers to a real script.

## AI Rules (`src/services/aiRules.ts` + `src/features/ai-rules.ts`)

The shared generator for `devboiler add ai-rules` and `devboiler create --ai`.

- **Targets:** `AGENTS.md` is always written. `CLAUDE.md` and `GEMINI.md` contain a short intro plus `@AGENTS.md` (the documented import syntax for both tools). `.github/copilot-instructions.md` carries a short stack/command summary plus a pointer to `AGENTS.md`. `.clinerules/devboiler.md` mirrors the same managed facts as `AGENTS.md`. `cursor` adds no file because Cursor reads `AGENTS.md` directly; the CLI says so in its notes. `all` selects every target.
- **User-owned vs managed:** when a file is created, its title/intro (and `AGENTS.md`'s “Project overview” section with the placeholder) is written outside the markers and is never rewritten. Only Stack, Commands, Structure, Conventions, and Rules for the assistant are managed. Existing files without markers get just the managed block appended — no overview is added.
- **Facts from the project:** package.json (React/Vite majors, TypeScript, Tailwind v4 and the Vite plugin, Zustand, React Router, Prettier/ESLint), tsconfig (`strict`, `@/*` paths), `vite.config.ts`, and existence checks for known folders/files. Commands list only the `dev`/`build`/`lint`/`format`/`test`/`preview` scripts that actually exist, using the detected package manager, and the `lint` line names the tool the command runs (`run oxlint`, `run ESLint`, or `run the linter`). The `@/` alias example only references `src/store/counterStore.ts` when that file exists, otherwise it states that `@/` maps to `src/`. Sections and bullets are omitted when the fact is absent.
- **Managed block:** `applyManagedBlock()` returns `create` (missing file), `update` (replace only the marked region), `append` (no markers — keep user text and add the block), `unchanged` (idempotent re-runs), or `skipped` (broken markers). Broken means anything other than exactly one begin marker followed by exactly one end marker — only one of the two, duplicated blocks, or reversed order. A skipped file is returned byte-identical, the plan carries a `Warning:` note, and `--yes`/`--force` never change that. The block is written with the file's dominant line ending, so CRLF files keep CRLF. Content outside the markers is never rewritten.
- **Auto-refresh:** `planAgentsRefresh()` overlays the pending `FeaturePlan` (packages plus created/modified file contents) on a `ProjectSnapshot`, regenerates every instruction file that already has a valid managed block, and `mergePlans()` folds them into the feature’s plan. It only runs on files that already exist (nothing is created) and never on a hand-written file without markers; broken markers produce a warning note instead of a rewrite.
- **Exit codes:** `add ai-rules` exits 1 with `Nothing was written: <paths> skipped because its devboiler markers are broken` when every target file is skipped. If at least one file is written and others are skipped, it exits 0 and prints the warnings for the skipped files.
- **Create flow:** `writeAiRulesFiles()` plans against the finished project and applies through `applyPlan()`, so a failure rolls the files back through the same transaction used by `add`.

## PackageManagerService (`src/services/PackageManagerService.ts`)

Two methods, both spawning through cross-spawn with `stdio: 'inherit'` (no shell) and registering every child in the child-process registry (`utils/childProcesses.ts`) so interrupts can terminate the whole process tree:

- `install(cwd)` — `npm install` / `pnpm install` / `yarn install` in the project directory.
- `addPackages(packages, cwd, dev)` — `npm install [-D]` / `pnpm add [-D]` / `yarn add [-D]`; a no-op for empty lists.

When `--skip-install` is active, `FeatureService` swaps installs for `installOrRecord()`: each package's latest version is resolved through `npm view <pkg> version` and written as `^<version>` into the generated `package.json` under `dependencies` or `devDependencies` (a failed lookup throws a clear error, which triggers the standard rollback).

## Doctor Command (`src/commands/doctor.ts` + `src/doctor/`)

Checks the local environment, renders a dashboard-style summary, and — inside a Vite + React project — runs five read-only project checks:

- **Checks (run concurrently via `Promise.all`):** Node.js version (must be `>= 22.18.0`), npm, git, pnpm, yarn.
- **Mandatory checks:** Node.js and npm — any failure yields a hard error verdict and exit code 1. git, pnpm, and yarn are optional: a missing tool produces a soft warning (`warn`) that also shows the check's install URL (git is optional because `create` never needs it).
- Missing package managers are reported with their correct install URLs: `https://pnpm.io/installation`, `https://yarnpkg.com`, `https://www.npmjs.com`.
- Binary discovery runs `where` on Windows and `which` elsewhere, and versions are read with `<binary> --version`; both are spawned through cross-spawn without a shell.

### Project checks (`src/doctor/projectChecks.ts`)

`runProjectChecks(root)` returns exactly five findings. The folder must have a readable `package.json` listing `react` and `vite` (the same `isViteReactProject()` gate as `add`); otherwise every check is `not-applicable` and doctor behaves exactly as it did in 1.3.x.

| id | What it reads | Fails when |
|---|---|---|
| `project.ai-rules-outdated` | `planAiRulesFiles()` on the existing instruction files | a managed block would change (`update`) |
| `project.ai-rules-markers` | `inspectManagedMarkers()` through the same plan | a file is `skipped` because its markers are broken |
| `project.lockfiles` | `LOCKFILES` from `src/features/project.ts` | more than one lockfile exists |
| `project.tailwind` | `findInstalledTailwindPackage()`, `findViteConfig()`, `locateStylesheet()`, `mainImportsStylesheet()` | Tailwind v4 is installed and the Vite plugin or the `@import "tailwindcss";` is missing |
| `project.alias` | `TSCONFIG_CANDIDATES` and `findViteConfig()` read as text | `@/*` is in the tsconfig `paths` or `'@'` in Vite `resolve.alias`, but not both |

Notes:

- A hand-written `AGENTS.md` without markers (`append`) is not a finding, and a PostCSS Tailwind setup, `vite-tsconfig-paths` or a missing tsconfig are `not-applicable` rather than failures.
- `project.lockfiles` names a package manager only when `package.json` declares one with `packageManager` (`"pnpm@9.1.0"`, an unsupported value counts as none). With a declaration the fix prompt keeps that manager's lockfile and deletes the others; without one it tells the agent to ask the user before deleting anything. The row says which case applies — doctor never infers a choice from a lockfile that exists.
- Read errors (EACCES, a directory where a file should be) surface as `could-not-check` with the error message; doctor never guesses.
- Every failure carries a `fix` prompt for a coding agent. doctor itself writes nothing: no file, no install, no git command beyond the read-only probes above.
- The last line of the dashboard comes from `projectVerdict()` (`src/doctor/report.ts`): `fail` wins, then `could-not-check` (`N of M project checks could not be checked`), otherwise "Project checks passed!". An unverified check is never counted as a pass, and never changes the exit code.

### Report and exit codes (`src/doctor/report.ts`)

- `buildDoctorReport()` assembles `{ schemaVersion: 1, project, checks, summary, error? }`; `doctorExitCode()` returns 1 when `summary.fail > 0` or `error` is set.
- `--json` skips the banner, the spinner and every `console.log`/`console.error` line so stdout is pure JSON (`JSON.stringify(report, null, 2)`); a crash is still reported as JSON with `error`.
- Statuses: `pass`, `warn`, `fail`, `could-not-check`, `not-applicable`. Only `fail` changes the exit code.


## Schemas (`src/schemas/index.ts`)

- `projectNameSchema` — non-empty, max 214 chars, `^[a-zA-Z0-9-_]+$`.
- `packageManagerSchema` — `z.enum(['npm', 'pnpm', 'yarn'])`.
- `createOptionsSchema` — name + package manager (default `npm`) + `skipInstall` + the four feature flags, all with defaults.
- `validateProjectName(name)` — safe-parses and returns `{ valid, error? }` for live prompt validation.

## Types (`src/types/index.ts`)

`PackageManager`, `FeatureFlags`, `CreateProjectConfig` (name / packageManager / skipInstall), `ProjectConfig` (config + feature flags), `DoctorCheckResult`, and the doctor report types: `DoctorCheckStatus` (`pass` / `warn` / `fail` / `could-not-check` / `not-applicable`), `DoctorCheckScope`, `DoctorFinding` (stable `id`, `status`, `summary`, optional `details` and `fix`), `DoctorProjectSummary`, `DoctorSummary` and `DoctorReport` (`schemaVersion: 1`).

## Utilities (`src/utils/`)

- `logger` — chalk-based, emoji-free: `success` / `error` / `warning` / `info` / `log` / `step` / `header` / `command` / `link`.
- `Spinner` / `createSpinner()` — thin ora wrapper (`start` / `update` / `succeed` / `fail` / `stop` / `isActive`).
- `childProcesses` — registry of spawned children (`trackChildProcess`) plus `killAllChildProcesses()` for interrupt cleanup (tree-kills with `cross-spawn`'s `taskkill /T /F` on Windows, `SIGTERM` elsewhere).

## Build & Development

```bash
npm install           # Install CLI dev dependencies
npm run build         # tsc → dist/
npm run dev           # tsc --watch
npm run typecheck     # tsc --noEmit -p tsconfig.typecheck.json (includes tests)
npm run clean         # rimraf dist/
npm run lint          # eslint src --ext .ts
npm run format        # prettier --write src/**/*.ts
npm pack              # Build the installable tarball
```

### The CLI's own `tsconfig.json`

The build is ESM end to end: `"type": "module"` in `package.json`, `module` and
`moduleResolution` set to `NodeNext`, `target` ES2022, strict mode on.

Two settings that used to be listed there are deliberately absent:
`esModuleInterop` and `allowSyntheticDefaultImports` are deprecated as of
TypeScript 7.0 (they are always enabled), and `NodeNext` already implies both, so
adding them back would only bring the editor's "This compiler option is
deprecated" warning back. Do not wait for the build to catch it: TypeScript 5.9.x
accepts both silently, so only a TypeScript 7 editor and the tsconfig JSON schema
flag them.

### Local end-to-end testing

```bash
npm pack                                # produces devboiler-<version>.tgz
npm install -g ./devboiler-1.2.0.tgz    # simulate a registry install
devboiler create test-app --add-tailwind --add-zustand --add-react-router --add-eslint-prettier
devboiler create test-app --yes         # fully headless, zero features
devboiler doctor
npm uninstall -g devboiler               # cleanup
```

Testing `add` against a real project:

```bash
devboiler create demo --yes
cd demo
devboiler add tailwind --dry-run   # preview only; git status / files stay clean
devboiler add tailwind --yes
devboiler add zustand --yes
npm run build
```

`npm run test:e2e` performs both flows against the packed tarball in a temp
directory: the full-feature scaffold, then `create base --yes` followed by
`add tailwind --yes` and `add zustand --yes` (with a dry-run byte comparison
first), and builds + lints both projects.

## Dependencies

### Production (used by the CLI itself — never added to generated projects)

| Package | Purpose |
|---------|---------|
| `chalk` (v6, ESM) | Colored terminal output |
| `commander` (v12) | CLI framework |
| `cross-spawn` (v7) | Spawns package managers/create-vite without a shell (resolves Windows `.cmd` shims, keeps space-containing paths intact, avoids DEP0190) |
| `fs-extra` (v11) | Enhanced file system operations |
| `ora` (v10) | Loading spinners |
| `prompts` (v2) | Interactive prompts |
| `zod` (v4) | Schema validation |

### Development

`typescript` v5, `@types/node`, `@types/fs-extra`, `@types/prompts`, `@types/cross-spawn`, `eslint` v8 + `@typescript-eslint/*` v8, `vitest` v5 and the `vite` peer it requires (v8), `rimraf` v6, `prettier` v3.

`npm audit` and `npm audit --omit=dev` report no vulnerabilities. The dev-only
advisories that used to be deferred here needed three breaking majors — `vitest`
3 → 5 (`tinypool`, `@vitest/mocker`), `rimraf` 5 → 6 (`glob`, `minimatch`) and
`@typescript-eslint/*` 7 → 8 (`minimatch`) — and were fixed by upgrading those
packages directly. `npm audit fix --force` is never the way to get there: it
changes majors without running the build, typecheck, lint and test suites.
Vitest 5 no longer bundles Vite, so `vite` is an explicit dev dependency; it is
the same Vite the tests run against.

### Packaging

The published package contains `dist`, `bin`, `assets`, `README.md`, `LICENSE`, and `CHANGELOG.md` (see the `files` array in `package.json`). `engines.node` is `>=22.18.0`; `src/index.ts` checks the running version before Commander starts and exits non-zero with an upgrade message on anything older. The logo consumed at runtime lives at `assets/devboiler.svg` and is resolved relative to the compiled code.

## Node.js Baseline (`>= 22.18.0`)

DevBoiler refuses to start below Node.js 22.18.0:

- `package.json` declares `"engines": { "node": ">=22.18.0" }`.
- `MINIMUM_NODE_VERSION` in `src/utils/nodeVersion.ts` is `22.18.0`; `isSupportedNodeVersion()` and `unsupportedNodeMessage()` are the single source of truth for the check and the wording.
- `src/index.ts` checks `process.versions.node` before Commander is configured and exits 1 with `DevBoiler requires Node.js >= 22.18.0. You are running <version>. Upgrade from https://nodejs.org/en/download`.
- `devboiler doctor` applies the same floor (`src/commands/doctor.ts`), and CI runs on 22.18.0, 22, 24 and 26.

The floor comes from **ESLint 10's dependency tree, not from `create-vite`**:

- `create-vite` 9.4.2 declares no `dependencies`, and its own `engines.node` is `^20.19.0 || >=22.12.0`. Its published tarball contains no `hashery` reference, so the scaffolder does not require 22.18 by itself.
- The `--eslint` variant of the React + TypeScript template is generated by writing ESLint 10 into the project: the `devDependencies` become `@eslint/js ^10.0.1`, `eslint ^10.17.0`, `eslint-plugin-react-hooks ^7.1.1`, `eslint-plugin-react-refresh ^0.5.8`, `globals ^17.15.0` (plus `typescript-eslint ^8.76.0` for the TS template), `oxlint` is removed, and a flat `eslint.config.js` is written. `devboiler create --add-eslint-prettier` and `devboiler add eslint-prettier` therefore put ESLint 10 into the project they touch.
- ESLint 10 does not require 22.18 in its own manifest (`eslint@10.17.0` allows `^20.19.0 || ^22.13.0 || >=24`), but its file-cache stack currently resolves `hashery` 3.x, which does: `eslint@10.17.0 → file-entry-cache@11.1.7 → flat-cache@6.1.25 → cacheable@2.6.0 → @cacheable/utils@2.5.2 → hashery@3.0.6`, and `hashery@3.0.6` declares `"engines": { "node": ">=22.18" }`. A second, older copy of the package (`hashery@1.5.1`, via `@keyv/bigmap`, `>=20`) is in the same tree; the 3.x copy is the one that sets the floor.

Reproduction, verified 2026-12-27 with Node 24.24.0 and npm 11.4.2:

```bash
mkdir eslint10-probe && cd eslint10-probe
npm init -y
npm install eslint@10
npm ls hashery
# devboiler-eslint10-probe@1.0.0
# └─┬ eslint@10.17.0
#   └─┬ file-entry-cache@11.1.7
#     └─┬ flat-cache@6.1.25
#       └─┬ cacheable@2.6.0
#         └─┬ @cacheable/utils@2.5.2
#           └── hashery@3.0.6
node -p "require('./node_modules/hashery/package.json').engines"
# { node: '>=22.18' }
```

npm only warns by default on an engine mismatch (`npm warn EBADENGINE …`, the install still exits 0) and fails with `npm error code EBADENGINE` when `engine-strict` is set. Because the range floats, the resolved copy moves with ESLint's releases — re-run the probe when the ESLint major changes.

## Known Limitations

- `--skip-install` requires network access: feature package versions are resolved through `npm view`, so an offline run exits with a clear error and rolls back the partially created project (or the files the `add` run touched).
- `devboiler add` only understands the canonical `plugins: [...]` shape in `vite.config.ts`. Other shapes are skipped with manual instructions rather than guessed at.
- The `add` rollback restores files, `package.json`, and lockfiles, but not `node_modules`; after a failed install, re-run the package manager.
- Ctrl+C cleanup kills the process tree of every tracked child; on Windows this relies on `taskkill /T /F`, and the directory removal retries briefly to work around file locks held just after processes are terminated.

## Limits and Where They Are Enforced

The README lists these in plain language under “What devboiler will not do”. This is the same list with the code path and the test names, so every claim can be checked in the source.

| It will not… | Enforced or tested by |
| --- | --- |
| install a package outside the template's dependencies and the features you select | Package installs come from `FeatureService` (`getFeatureConfigs()` plus the ESLint fallback inside `addEslintPrettier()`) in `create`, and from `plan.packages` in `add`, which each feature's `plan()` builds (`src/features/apply.ts`). The plans are asserted in `src/features/features.test.ts`. |
| write files before showing you the plan in `add` | `runAdd()` prints `buildPreviewLines(plan)` before calling `applyPlan()`, and `--dry-run` returns before applying (`src/features/runAdd.ts`). Tests: “previews the plan with --dry-run and writes nothing”, “--dry-run writes nothing and neither installs nor records packages”. |
| overwrite the example files it would create | The Zustand store and the router file are only planned when missing (`src/features/zustand.ts`, `src/features/react-router.ts`), and `applyPlan()` refuses an existing create target (“Refusing to overwrite existing file”). Tests: “does not plan an existing store file again”, “refuses to overwrite a file created after planning and rolls back”. |
| change text outside its markers in the AI files | `applyManagedBlock()` replaces only the region between the markers, appends to files without markers, and returns broken-marker files byte-identical (`src/services/aiRules.ts`). Tests: “replaces only the text between the markers, leaving user text intact”, “appends a block to a file without markers and never rewrites it”, “returns the file byte-identical and reports skipped”, “preserves edited overview text across add ai-rules, then reports no diff”. |
| edit a config it cannot parse | A `vite.config.ts` without a plain `plugins: [...]` array is skipped and the lines to add are printed (`src/features/tailwind.ts`); an ESLint config without `export default`, or one that already has an `eslint.config.base.*`, is left alone (`src/features/eslint-prettier.ts`). Tests: “skips the Vite edit and prints manual steps when the config shape is unexpected”, “leaves a config without "export default" untouched and explains why”, “only prints instructions when no ESLint flat config exists”. |
| restore `node_modules` after a failed run | It does not. Rollback restores files (including `package.json` and lockfiles) and deletes files the run created, then prints `package.json and lockfiles were restored; node_modules may need a re-install.` (`src/features/apply.ts`, `src/commands/add.ts`). |
| run a git command that changes the repository | `devboiler doctor` reads `git --version` (`src/commands/doctor.ts`), and `add` only calls `git rev-parse --is-inside-work-tree` and `git status --porcelain` (`src/features/project.ts`); there is no commit, checkout, reset or push anywhere in `src/`. |
| change the project while checking it | `doctor` only reads: `runProjectChecks()` uses `readPackageJson`, `findViteConfig`, `locateStylesheet`, `planAiRulesFiles` and `pathExists` (`src/doctor/projectChecks.ts`), never `fs.write*`, `applyPlan` or a package-manager spawn. Tests: “never changes a file” (tree snapshot before/after) and the E2E lockfile scenario (exit 1 with `package.json`, `vite.config.ts` and `src/index.css` byte-identical). |
| send code or usage data anywhere | `src/` contains no HTTP client and no telemetry code; network traffic comes only from the package-manager processes it spawns (`npx`/`dlx`, installs, `npm view` for `--skip-install`). |
| install anything globally | `create` runs `create-vite` through npx, `pnpm dlx` or `yarn dlx` (`src/services/ViteService.ts`), and `add` runs the project's package manager inside the project (`src/services/PackageManagerService.ts`). |

## Future Extensibility

The service-based architecture enables:

- **New features** — add an entry to `FeatureService.getFeatureConfigs()` plus an `addX()` method, and a matching `--add-x` flag in `create.ts`; for `devboiler add`, add a `FeatureDefinition` to `src/features/` (`detect()` + `plan()`) and register it in `src/features/index.ts`.
- **New stacks** — a new service class alongside `ViteService` (the CLI would grow a stack selector flag).
- **Plugin / config system** — a `.devboilerrc` config file and/or lifecycle hooks (`beforeCreate` / `afterCreate`).
- **Template files** — the string snippets in `FeatureService` could be moved to static template files, trading the current zero-artifact approach for easier diffing and review.