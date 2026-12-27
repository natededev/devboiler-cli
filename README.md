# devboiler

devboiler creates a React + Vite + TypeScript project from the official `create-vite` template and strips the demo code, or adds one of the same extras to a project you already have.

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

- the demo code removed: `src/App.css` and the template's demo assets are deleted, `src/index.css` is emptied, and `src/App.tsx` is replaced by a minimal component
- `@/*` mapped to `src/` in `tsconfig.app.json` and `vite.config.ts`
- TypeScript `strict` enabled
- the page title set to `DevBoiler | <project>` and `public/favicon.svg` pointing at the devboiler logo
- the template's own scripts (`dev`, `build`, `lint`, `preview`), so `npm run build` and `npm run lint` work after `npm install`
- no devboiler packages: `package.json` contains the template's dependencies plus exactly the features you selected

If a step fails, the partially created directory is deleted and the CLI exits with code 1. On Ctrl+C or SIGTERM it kills any child process, removes the directory and exits with code 130.

## Add a feature to an existing project

```bash
cd my-existing-app
npx devboiler add tailwind
```

The current folder must contain a `package.json` that lists `react` and `vite` — the same stack `create` produces. The package manager comes from the lockfile (`package-lock.json`, `pnpm-lock.yaml` or `yarn.lock`), falling back to npm; `-p` overrides it. Outside such a project the command stops with a clear message and exit code 1.

A run goes like this:

1. If the feature is already there, it says so and exits 0 without touching anything.
2. It prints the packages to install, the files it will create, the files it will modify, and a colored unified diff for every modified file. When the project has a devboiler-managed `AGENTS.md`, that refresh is part of the same preview.
3. It asks `Apply these changes?` with No as the default. `--yes` applies without asking; `--dry-run` stops after the preview and writes nothing.
4. It applies everything as one transaction: if a write or an install fails, modified files are restored and files created by the run are deleted before it exits with code 1. Ctrl+C does the same rollback and exits with code 130.

Git: in a repository with uncommitted changes it warns and asks before changing anything (default No; `--yes` or `--force` skip that question). Outside a git repository it warns that the changes cannot be undone with git.

### Features

| Feature | What it adds |
| --- | --- |
| `tailwind` | `tailwindcss` and `@tailwindcss/vite` as devDependencies, the plugin import and `tailwindcss()` in the `plugins` array of `vite.config.ts`, and `@import "tailwindcss";` at the top of the stylesheet `src/main.tsx` imports |
| `zustand` | `zustand` as a dependency and, when it does not exist yet, `src/store/counterStore.ts` with a typed example store |
| `react-router` | `react-router-dom` as a dependency and, when it does not exist yet, `src/router.tsx` with a small `createBrowserRouter` example. `App.tsx` and `main.tsx` are not modified; the two imports needed to mount the router are printed |
| `eslint-prettier` | `prettier` and `eslint-config-prettier` as devDependencies, `.prettierrc` when no Prettier config exists, a `format` script, and `eslint-config-prettier` layered on an existing flat `eslint.config.js/mjs/ts` (the original is kept as `eslint.config.base.<ext>`; a config without `export default` is left untouched and the manual step is printed) |
| `ai-rules` | `AGENTS.md` plus the tool files selected with `--tools` (see below). Same preview, confirmation, transaction and rollback as every other feature |

Two behaviours worth knowing:

- `--skip-install` records the latest published versions (`^x.y.z`, looked up with `npm view`) in `package.json` instead of installing; run your package manager's install afterwards.
- If `vite.config.ts` has no `plugins: [...]` array, devboiler does not guess. It skips that edit and prints the exact lines to add.

## AI instruction files

devboiler can write instruction files that tell an AI assistant how the project is actually built, so it stops inventing scripts and conventions.

```bash
# new project
npx devboiler create my-app --ai all

# existing Vite + React project
npx devboiler add ai-rules --tools claude,gemini,copilot,cline
```

`AGENTS.md` is always generated. The other files are optional:

| Tool | File | How it shares the rules |
| --- | --- | --- |
| *(always)* | `AGENTS.md` | the shared instruction file |
| `claude` | `CLAUDE.md` | imports `@AGENTS.md` (Claude Code's import syntax) |
| `gemini` | `GEMINI.md` | imports `@AGENTS.md` (Gemini CLI's `@file.md` import) |
| `copilot` | `.github/copilot-instructions.md` | short summary plus a pointer to `AGENTS.md` |
| `cline` | `.clinerules/devboiler.md` | the same managed content as `AGENTS.md` |
| `cursor` | — | Cursor reads `AGENTS.md` from the project root, so no extra file is created |
| `all` | — | every target above |

`--ai` without a value selects Claude. `add ai-rules` without `--tools` asks which tools to write (a headless `--yes` run uses Claude). `create --yes` without `--ai` creates no AI files. In an interactive `create`, one extra question asks whether to generate them and which tools to use.

The generated block is built from what the project actually contains (during `add`, from the project after the planned change):

- **Stack** — React and Vite majors, TypeScript (with strict mode when enabled), Tailwind v4, Zustand, React Router, Prettier, ESLint. A bullet only appears when the package or config is there, or is part of the change being applied.
- **Commands** — only the scripts present in `package.json`, written with the detected package manager.
- **Structure** — only folders and files that exist.
- **Conventions** — only what is configured, for example the `@/` alias or the Tailwind plugin.
- **Rules for the assistant** — run the build and lint before declaring a task done, do not add dependencies without asking, do not edit lockfiles by hand, keep changes small.

**Refreshing.** Re-run `devboiler add ai-rules` to regenerate the files. Adding any other feature also refreshes an existing `AGENTS.md` block in the same preview, confirmation and transaction.

**Editing safely.** A generated file is split by `<!-- devboiler:begin -->` and `<!-- devboiler:end -->`. Everything outside those markers belongs to you: the title, the intro, and the `AGENTS.md` "Project overview" section are written once and never touched again. Everything between the markers is generated and replaced on refresh.

- A file without markers gets the block appended at the end; your text is not rewritten.
- A file with broken markers (one marker missing, duplicated blocks, or reversed order) is left byte-identical, reported with a warning, and skipped. When every target file is skipped this way, the command exits with code 1.
- `--yes` and `--force` do not bypass any of this; they only skip confirmation questions.

## What devboiler will never do

These are promises the code keeps; each one is covered by the points above or by the tests.

- **Never install a package you did not select.** The generated `package.json` holds the template's dependencies plus your selected features. devboiler's own dependencies stay in the CLI.
- **Never change a file before showing you the diff.** `add` prints the plan and diffs first and defaults to No; `--yes` skips the question, `--dry-run` stops at the preview.
- **Never replace a file you already have.** The Zustand store and the router example are only created when missing, and `add react-router` does not touch `App.tsx` or `main.tsx`. Anything that already exists is only edited as shown in the diff.
- **Never rewrite your text in the AI files.** Only the markers' interior is generated; the rest is yours.
- **Never guess at a config it cannot read.** Unfamiliar `vite.config.ts` or ESLint configs are left alone and the manual change is printed.
- **Never leave a half-applied change.** A failed run restores modified files (including `package.json` and lockfiles) and deletes files it created. `node_modules` is not restored, so the CLI tells you a re-install may be needed.
- **Never touch your git history.** It runs `git rev-parse --is-inside-work-tree` and `git status --porcelain` to decide whether to warn. It never commits, checks out, resets or pushes.
- **Never send your code anywhere.** There is no telemetry and no account. Network traffic comes only from the package manager commands devboiler runs for you: downloading the pinned `create-vite`, installing packages, and `npm view` lookups when you pass `--skip-install`.
- **Never install anything globally.** `create` runs `create-vite` through npx, `pnpm dlx` or `yarn dlx`; `add` installs into the current project.

## Commands and flags

| Command | What it does |
| --- | --- |
| `devboiler create [name]` | scaffold a new project (interactive) |
| `devboiler create [name] --yes` | scaffold without prompts (npm unless `-p`, no features unless a flag is passed) |
| `devboiler add <feature>` | add one feature to an existing Vite + React project |
| `devboiler add ai-rules` | generate `AGENTS.md` and the selected tool files |
| `devboiler doctor` | check Node.js, npm, pnpm, yarn and git |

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

### Exit codes

| Code | Meaning |
| --- | --- |
| `0` | the run succeeded, the feature was already present, you declined the confirmation, or it was a dry run |
| `1` | invalid options or values, not a Vite + React project, unknown feature, unsupported Node.js version, a failed run (after rollback), or every AI file skipped because of broken markers |
| `130` | Ctrl+C or SIGTERM during `create` or `add` (after cleanup or rollback) |

## Requirements

- **Node.js >= 22.18.0.** Node 18 and 20 are end-of-life, and the pinned `create-vite` 9.x release needs 22.18 or newer. On an older version the CLI prints `DevBoiler requires Node.js >= 22.18.0. You are running <version>. Upgrade from https://nodejs.org/en/download` and exits with code 1.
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

It needs Node.js and npm (it packs and installs the CLI and downloads `create-vite`), Python 3.10+ with Pillow, and a monospace font.

## Security

Please report vulnerabilities privately — see [SECURITY.md](SECURITY.md) or open a private advisory at <https://github.com/natededev/devboiler-cli/security/advisories/new>. Do not open a public issue for a security problem.

## License

MIT. See [LICENSE](LICENSE).
