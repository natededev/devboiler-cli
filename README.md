<div align="center">

<img src="https://raw.githubusercontent.com/natededev/devboiler-cli/main/assets/devboiler.svg" width="120" height="120" alt="devboiler logo" />

</div>

# devboiler

devboiler creates a React + Vite + TypeScript project from the official `create-vite` template and removes its demo page, styles and assets, or adds one of the same extras to a project you already have.

[![npm version](https://img.shields.io/npm/v/devboiler.svg?style=flat-square&color=zinc)](https://www.npmjs.com/package/devboiler)
[![CI](https://github.com/natededev/devboiler-cli/actions/workflows/ci.yml/badge.svg?style=flat-square)](https://github.com/natededev/devboiler-cli/actions/workflows/ci.yml)
[![license](https://img.shields.io/github/license/natededev/devboiler-cli?style=flat-square&color=zinc)](LICENSE)

![devboiler add tailwind --dry-run in a project that already has an AGENTS.md](https://raw.githubusercontent.com/natededev/devboiler-cli/main/assets/devboiler-add.gif)

That recording is a real `devboiler add tailwind --dry-run` run in a project with a devboiler `AGENTS.md`: it shows the planned package installs, the diffs for `vite.config.ts` and `src/index.css`, and the update devboiler would make to `AGENTS.md`. It is regenerated with [`scripts/demo-gif.py`](scripts/demo-gif.py).

## Quick start

```bash
npx devboiler create
```

The prompts ask for:

1. a project name
2. a package manager (npm, pnpm or yarn)
3. four optional features — Tailwind CSS, Zustand, React Router, ESLint + Prettier
4. whether to generate AI instruction files, and for which tools

For a non-interactive run:

```bash
npx devboiler create my-app --yes                              # npm, no features, no prompts
npx devboiler create my-app --add-tailwind --add-zustand        # npm, two features
npx devboiler create my-app -p pnpm --skip-install              # pnpm, install later
npx devboiler create my-app --ai all                            # AGENTS.md + every tool file
```

The result is the `create-vite` 9.4.2 `react-ts` template (React 19, Vite 8) with:

- the demo code removed: `src/App.css`, `public/vite.svg`, `public/icons.svg` and `src/assets/` are deleted when present, `src/index.css` is emptied, and `src/App.tsx` is replaced by a minimal component
- `@/*` mapped to `src/` in `vite.config.ts` and in `tsconfig.app.json` (or the root `tsconfig.json` when the template has no app config), skipped when those files already contain a `resolve:` block or a `"paths"` entry
- TypeScript `strict` enabled
- the page title set to `DevBoiler | <project>` and `public/favicon.svg` pointing at the devboiler logo
- the template's own scripts (`dev`, `build`, `lint`, `preview`); `npm run build` and `npm run lint` pass in a freshly generated app (the E2E test does exactly that)
- no `devboiler` entry: `package.json` contains the template's dependencies plus the packages the selected features need

If a step fails, the CLI tries to remove the partially created directory and exits with code 1. On Ctrl+C or SIGTERM it kills any child process, retries removing the directory (warning if it cannot), and exits with code 130.

## Add a feature to an existing project

```bash
cd my-existing-app
npx devboiler add tailwind
```

The current folder must contain a `package.json` that lists `react` and `vite` (in `dependencies` or `devDependencies`) — the same stack `create` produces. The package manager comes from the lockfile (`package-lock.json`, `pnpm-lock.yaml` or `yarn.lock`), falling back to npm; `-p` overrides it. Outside such a project the command stops with a clear message and exit code 1.

A run goes like this:

1. If the feature is already there, it says so and exits 0 without touching anything.
2. It prints the packages to install, the files it will create, the files it will modify, and a unified diff for each modified file (colored when output goes to a terminal). When the project has a devboiler-managed `AGENTS.md`, that refresh is part of the same preview.
3. It asks `Apply these changes?` with No as the default. `--yes` applies without asking; `--dry-run` stops after the preview and writes nothing.
4. It applies the file changes as one transaction: if a write or a later step fails, modified files are restored and files created by the run are deleted, then it exits with code 1. Ctrl+C does the same rollback and exits with code 130.

The install itself is not part of the printed diff. When the package manager runs, it rewrites `package.json` (adding the version ranges) and the lockfile, so those two files change beyond what the preview showed. devboiler snapshots `package.json` and `package-lock.json`/`pnpm-lock.yaml`/`yarn.lock` before it writes anything, so a failed run can put them back. `--skip-install` instead rewrites `package.json` itself to record the versions.

Git: in a repository with uncommitted changes it warns and asks before changing anything (default No; `--yes` or `--force` skip that question). Outside a git repository it warns that the changes cannot be undone with git.

### Features

| Feature | What it adds |
| --- | --- |
| `tailwind` | `tailwindcss` and `@tailwindcss/vite` as devDependencies, the plugin import and `tailwindcss()` in the `plugins: [...]` array of `vite.config.ts`, and `@import "tailwindcss";` at the top of the stylesheet `src/main.tsx` imports |
| `zustand` | `zustand` as a dependency and, when it does not exist yet, `src/store/counterStore.ts` with a typed example store |
| `react-router` | `react-router-dom` as a dependency and, when it does not exist yet, `src/router.tsx` with a small `createBrowserRouter` example. `App.tsx` and `main.tsx` are not modified; the two imports needed to mount the router are printed |
| `eslint-prettier` | `prettier` and `eslint-config-prettier` as devDependencies, `.prettierrc` when no Prettier config exists, a `format` script when there is none, and `eslint-config-prettier` layered on an existing flat `eslint.config.js/mjs/ts` (the original is kept as `eslint.config.base.<ext>`; a config without `export default` is left untouched and the manual step is printed) |
| `ai-rules` | `AGENTS.md` plus the tool files selected with `--tools` (see below). Same preview, confirmation, transaction and rollback as every other feature |

Two behaviours worth knowing:

- `--skip-install` records the latest published versions (`^x.y.z`, looked up with `npm view`) in `package.json` instead of installing; run your package manager's install afterwards.
- If `vite.config.ts` has no `plugins: [...]` array, devboiler does not guess. It skips that edit and prints the exact lines to add.

## AI instruction files

devboiler can write instruction files that describe the stack, the scripts that exist and the conventions that are configured, so an assistant does not have to guess them.

```bash
# new project
npx devboiler create my-app --ai all

# existing Vite + React project
npx devboiler add ai-rules --tools claude,gemini,copilot,cline
```

`AGENTS.md` is always the main target; the other files are optional:

| Tool | File | How it shares the rules |
| --- | --- | --- |
| *(always)* | `AGENTS.md` | the shared instruction file |
| `claude` | `CLAUDE.md` | imports `@AGENTS.md` (Claude Code's import syntax) |
| `gemini` | `GEMINI.md` | imports `@AGENTS.md` (Gemini CLI's `@file.md` import) |
| `copilot` | `.github/copilot-instructions.md` | short summary plus a pointer to `AGENTS.md` |
| `cline` | `.clinerules/devboiler.md` | the same managed content as `AGENTS.md` |
| `cursor` | — | Cursor reads `AGENTS.md` from the project root, so no extra file is created |
| `all` | — | all five tools above (Cursor still adds no file) |

`--ai` without a value selects Claude. `add ai-rules` without `--tools` asks which tools to write (a headless `--yes` run uses Claude). `create --yes` without `--ai` creates no AI files. In an interactive `create`, one extra question asks whether to generate them and which tools to use.

The generated block is built from what the project actually contains (during `add`, from the project after the planned change):

- **Stack** — React and Vite majors, TypeScript (with strict mode when enabled), Tailwind v4, Zustand, React Router, Prettier, ESLint. A bullet only appears when the package or config is there, or is part of the change being applied.
- **Commands** — the `dev`, `build`, `lint`, `format`, `test` and `preview` scripts, with the detected package manager, and only when they exist in `package.json`. The `lint` line names the tool the script runs: `run oxlint`, `run ESLint`, or `run the linter` when the command is neither.
- **Structure** — only folders and files that exist.
- **Conventions** — only what is configured, for example the `@/` alias or the Tailwind plugin.
- **Rules for the assistant** — run the build and lint before declaring a task done, do not add dependencies without asking, do not edit lockfiles by hand, keep changes small.

**Refreshing.** Re-run `devboiler add ai-rules` to regenerate the files. Adding any other feature also refreshes every devboiler-managed block that already exists (`AGENTS.md` and the tool files, when they have a valid one) in the same preview, confirmation and transaction — so the Cline mirror and `AGENTS.md` never drift apart.

**Editing safely.** A generated file is split by `<!-- devboiler:begin -->` and `<!-- devboiler:end -->`. Everything outside those markers belongs to you: the title, the intro, and the `AGENTS.md` "Project overview" section are written once and never touched again. Everything between the markers is generated and replaced on refresh.

- A file without markers gets the block appended at the end; your text is not rewritten.
- A file with broken markers (one marker missing, duplicated blocks, or reversed order) is left byte-identical, reported with a warning, and skipped. When every target file is skipped this way, the command exits with code 1.
- `--yes` and `--force` do not change how the markers are handled.

## Check a project with `doctor`

`devboiler doctor` checks the machine (Node.js, npm, pnpm, yarn, git) and — when the current folder is a Vite + React project — five things about the project itself:

| Check | Passes when |
| --- | --- |
| AI rules up to date | every devboiler-managed block matches what `add ai-rules` would write for the project as it is now |
| AI rule markers | each instruction file has exactly one `<!-- devboiler:begin -->` / `<!-- devboiler:end -->` pair |
| Single lockfile | at most one of `package-lock.json`, `pnpm-lock.yaml`, `yarn.lock` exists |
| Tailwind wiring | Tailwind v4 is installed, `@tailwindcss/vite` is registered in the Vite config, and the entry stylesheet imports Tailwind |
| Alias in sync | `@/` is declared in both the `tsconfig` `paths` and Vite `resolve.alias` — or in neither |

The lockfile prompt never picks a package manager for you. When `package.json` declares one (`"packageManager": "pnpm@9.1.0"`), the prompt keeps that manager's lockfile and deletes the others; when it does not, the prompt tells your agent to ask which package manager you want **before** deleting any lockfile and to record the answer in `package.json`. A lockfile that happens to exist — `package-lock.json`, for example — is not treated as a choice.

Each finding comes with a plain explanation and a ready-to-paste prompt for a coding agent. doctor never fixes anything itself: it writes no file, installs nothing, and only runs the read-only probes it needs (`where`/`which` and `--version`).

When a config cannot be read reliably the check says `could not check` instead of guessing — an unreadable `vite.config.ts`, for example, or a project whose `src/main.tsx` imports no stylesheet, so the entry stylesheet cannot be confirmed. A Tailwind setup that deliberately uses PostCSS (`tailwindcss` v3, or `@tailwindcss/postcss`) is reported as not applicable rather than flagged, and so is a project that resolves `@/` through `vite-tsconfig-paths`. In that case the last line of the report says how many project checks could not be checked (`1 of 5 project checks could not be checked`) — doctor never counts them as passes.

```bash
devboiler doctor            # human-readable report with fix prompts
devboiler doctor --json     # machine-readable report (stdout is JSON only)
```

The JSON payload has a stable shape: `schemaVersion`, `project` (`root`, `isViteReactProject`, `packageManager`), `checks[]` and `summary` counts. Every check carries a stable `id`, a `scope`, a `status`, a `name` and a `summary`; project findings also carry `details` and a `fix` prompt.

| ids | scope |
| --- | --- |
| `env.node`, `env.npm`, `env.pnpm`, `env.yarn`, `env.git` | environment |
| `project.ai-rules-outdated`, `project.ai-rules-markers`, `project.lockfiles`, `project.tailwind`, `project.alias` | project |

Statuses are `pass`, `warn` (a missing optional tool), `fail`, `could-not-check` and `not-applicable`. Outside a Vite + React project the five project checks are reported as `not-applicable`, and the human-readable output is exactly what it was in 1.3.x.

**Exit codes:** `0` when there are no problems, `1` when at least one check failed. `warn`, `could-not-check` and `not-applicable` do not change the exit code — doctor fails only for problems it could verify.

## What devboiler will not do

- **Install packages you did not ask for.** Installs cover the template's own dependencies plus the features you select — nothing else.
- **Write files before showing you the plan in `add`.** The preview comes first, and `--dry-run` stops after it: nothing is written or installed.
- **Overwrite the example files it would create.** The Zustand store and the router file are only created when they are missing; an existing target is refused and the run rolls back.
- **Change your own text in the AI files.** Only the text between the `<!-- devboiler:begin -->` and `<!-- devboiler:end -->` markers is generated; everything outside them is yours. A file with broken markers is left byte-identical.
- **Edit a config it cannot parse.** A `vite.config.ts` without a plain `plugins: [...]` array is skipped and the lines to add are printed; an ESLint config without `export default`, or one that already has an `eslint.config.base.*`, is left alone.
- **Restore `node_modules` after a failed run.** A rollback restores the files it changed (including `package.json` and the lockfiles) and deletes the files the run created, then prints that `node_modules` may need a re-install.
- **Change anything when it checks a project.** `devboiler doctor` writes no file, installs nothing and spawns no package manager: it reads the project and prints findings with fix prompts for you (or your agent) to apply.
- **Run a git command that changes your repository.** The only git commands it runs are `git --version`, `git rev-parse --is-inside-work-tree` and `git status --porcelain` — none of them change anything: there is no commit, checkout, reset or push.
- **Send your code or usage data anywhere.** There is no HTTP client and no telemetry; network traffic comes only from the package-manager processes it spawns.
- **Install anything globally.** `create` runs `create-vite` through npx, `pnpm dlx` or `yarn dlx`, and `add` runs your project's package manager inside the project.

Each of these, with the function that enforces it and the tests that cover it, is listed in [IMPLEMENTATION.md](IMPLEMENTATION.md#limits-and-where-they-are-enforced).

## Commands and flags

| Command | What it does |
| --- | --- |
| `devboiler create [name]` | scaffold a new project (interactive) |
| `devboiler create [name] --yes` | scaffold without prompts (npm unless `-p`, no features unless a flag is passed) |
| `devboiler add <feature>` | add one feature to an existing Vite + React project |
| `devboiler add ai-rules` | generate `AGENTS.md` and the selected tool files |
| `devboiler doctor` | check Node.js, npm, pnpm, yarn and git, plus five project checks inside a Vite + React project (`--json` for a machine-readable report) |

### `create`

| Flag | Description |
| --- | --- |
| `-p, --package-manager <npm \| pnpm \| yarn>` | package manager to install with; a headless run defaults to npm |
| `-y, --yes` | skip every prompt; requires a project name; adds no features unless `--add-*` or `--ai` is passed |
| `--add-tailwind` | Tailwind CSS v4 via `@tailwindcss/vite` |
| `--add-zustand` | Zustand plus `src/store/counterStore.ts` |
| `--add-react-router` | React Router plus a routed `App.tsx` |
| `--add-eslint-prettier` | ESLint + Prettier (scaffolds create-vite's ESLint variant) |
| `--ai [tools]` | generate AI files; `claude` when the value is omitted; accepts `claude`, `gemini`, `copilot`, `cline`, `cursor`, `all` (comma-separated) |
| `--skip-install` | do not install; record the latest `^version` of each package in `package.json` instead |

Passing any `--add-*` flag also skips the feature prompts; features you do not name stay off.

### `add`

| Flag | Description |
| --- | --- |
| `-y, --yes` | apply without asking (also skips the uncommitted-changes question) |
| `--dry-run` | print the preview and exit 0; nothing is written or installed |
| `-p, --package-manager <npm \| pnpm \| yarn>` | override the lockfile-based detection |
| `--skip-install` | record the latest `^version` in `package.json` instead of installing |
| `--force` | skip the uncommitted-changes question |
| `--tools <list>` | `ai-rules` only: `claude`, `gemini`, `copilot`, `cline`, `cursor`, `all` |

`devboiler -v` prints the version and `devboiler <command> --help` prints the flags above.

### `doctor`

| Flag | Description |
| --- | --- |
| `--json` | print the report as JSON and nothing else on stdout (exit code is unchanged) |

### Exit codes

| Code | Meaning |
| --- | --- |
| `0` | the run succeeded, the feature was already present or there was nothing to write, you declined the confirmation, it was a dry run, or `doctor` found no problem |
| `1` | invalid options or values, not a Vite + React project, unknown feature, unsupported Node.js version, a failed run (after rollback), every AI target skipped because of broken markers, or a failing `doctor` check |
| `130` | Ctrl+C or SIGTERM during `create` or `add` (after cleanup or rollback) |

## Requirements

- **Node.js 22.18.0 or newer.** `engines.node` is `>=22.18.0`, and the CLI refuses to start on older versions: it prints `DevBoiler requires Node.js >= 22.18.0. You are running <version>. Upgrade from https://nodejs.org/en/download` and exits with code 1. CI runs on 22.18.0, 22, 24 and 26; Node 18 and 20 are end-of-life.
- **A package manager:** npm (bundled with Node.js), pnpm or yarn. Yarn 1 scaffolds through npx because its versioned `yarn create` cannot run a pinned release; dependencies are still installed with yarn.
- **Network access:** `create` downloads the pinned `create-vite` 9.4.2 through npx/dlx, and package installs come from the registry. Set `DEVBOILER_CREATE_VITE` to a plain version (`9.4.2`, `v9.4.2`, `9.4.2-beta.1`) or a dist-tag (`latest`, `next`, `beta`) to test another release; anything else is rejected before any prompt with exit code 1. `add --dry-run` needs no network.
- **An existing project for `add`:** `package.json` must list `react` and `vite`.
- **git (optional):** used only to warn about uncommitted changes and reported by `devboiler doctor`. It is never required for `create`.

## Contributing

Bug reports, feature ideas and pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) has the setup and commit conventions; in short:

```bash
npm run build       # type-check and compile src/ to dist/
npm run typecheck   # type-check src/ including tests (no emit)
npm run lint        # ESLint over src/
npm test            # unit tests (Vitest, offline)
npm run test:e2e    # full smoke test: build → npm pack → install the tarball → create and add → build and lint the generated app (needs network)
```

CI runs build, lint, typecheck and unit tests on Node 22.18.0, 22, 24 and 26 (Ubuntu) plus Node 24 on Windows and macOS for pushes to and pull requests against `main`. The E2E workflow runs on pull requests to `main` and weekly, once against the pinned `create-vite` and once against `latest`.

The README recording is generated, not hand-made:

```bash
python scripts/demo-gif.py    # rewrites assets/devboiler-add.gif
```

It needs Node.js, npm (it packs and installs the CLI and downloads `create-vite`), git (it creates a throwaway commit so the recorded run starts from a clean work tree), Python 3.10+ with Pillow, and a monospace font.

## Security

Please report vulnerabilities privately — see [SECURITY.md](SECURITY.md) or open a private advisory at <https://github.com/natededev/devboiler-cli/security/advisories/new>. Do not open a public issue for a security problem.

## License

MIT. See [LICENSE](LICENSE).
