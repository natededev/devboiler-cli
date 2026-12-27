<div align="center">

<img src="./assets/devboiler.svg" width="120" height="120" alt="devboiler logo" />

# DevBoiler

### The Hyper-Minimalist, Zero-Bloat Scaffolder for Modern Web Stacks

[![npm version](https://img.shields.io/npm/v/devboiler.svg?style=flat-square&color=zinc)](https://www.npmjs.com/package/devboiler)
[![CI](https://github.com/natededev/devboiler-cli/actions/workflows/ci.yml/badge.svg?style=flat-square)](https://github.com/natededev/devboiler-cli/actions/workflows/ci.yml)
[![license](https://img.shields.io/github/license/natededev/devboiler-cli?style=flat-square&color=zinc)](LICENSE)

---

</div>

DevBoiler is an open-source command-line orchestration engine engineered to initialize production-ready, clean web workspaces instantly. It eliminates configuration fatigue, hidden wrappers, and boilerplate accumulation.

---

## 🏗️ Core Architecture and Security Framework

Unlike traditional template generators that pull downstream repository clones containing unvetted configurations, DevBoiler utilizes a direct, programmatic compilation layer modeled after enterprise pipeline primitives.

### Zero-Bloat Generated Output

Projects scaffolded by DevBoiler declare nothing beyond the official React + Vite + TypeScript template and the optional features you explicitly select — no wrapper libraries, no hidden runtimes, no leftovers. (DevBoiler itself is a small Node package with a handful of dependencies; those belong to the CLI and never end up in your generated project's `package.json`.)

### Error Rollback

Each `create` run is treated as a single workflow: if any step fails (a command exits with a non-zero code or a file operation is rejected), the partially generated project directory is deleted before the CLI exits, so you never inherit a half-configured workspace. Interrupting the run yourself is covered too: on Ctrl+C (SIGINT) or SIGTERM, DevBoiler terminates any child processes, removes the partially created directory, and exits with code 130.

### Native Compilation Pipelines

Harnesses the native Vite compiler plugin for Tailwind CSS v4, completely bypassing legacy PostCSS abstractions for high-performance builds.

Following the design parameters found within the [Vite Core Repository](https://github.com/vitejs/vite), DevBoiler acts as a transparent orchestrator over the native build tool, ensuring your configuration remains clean, modular, and directly aligned with upstream specifications.

---

## 🚀 Quick Start

Launch the interactive setup wizard globally instantly without installation:

```bash
npx devboiler create
```

| Command | Purpose |
|---------|---------|
| `devboiler create [name]` | Scaffold a new React + Vite + TypeScript project (interactive) |
| `devboiler create [name] --yes` | Scaffold non-interactively (npm, no features) |
| `devboiler add <feature>` | Add one feature to an existing Vite + React project |
| `devboiler add ai-rules` | Generate `AGENTS.md` and AI tool instruction files |
| `devboiler doctor` | Check Node.js, npm, pnpm, yarn, and git availability |

---

## ➕ Add features to an existing project

`devboiler add` layers one feature onto a project you already have. It expects the current folder to contain a `package.json` that lists `react` and `vite` — the same stack `create` produces. The package manager is taken from the lockfile (`package-lock.json`, `pnpm-lock.yaml`, or `yarn.lock`), falling back to npm; `-p` overrides it.

```bash
cd my-existing-app

devboiler add tailwind              # print the plan, then confirm (default: No)
devboiler add zustand --yes         # apply without asking
devboiler add react-router --dry-run  # print the plan and exit; writes nothing
```

What it does:

1. Detects the project and the package manager, and stops with a clear message outside a Vite + React project.
2. Says so and exits 0 when the feature is already present.
3. Prints the packages to install, the files it will create, and a colored unified diff for every file it will modify.
4. Asks `Apply these changes? (y/N)` unless `--yes` is passed. `--dry-run` stops after the preview.
5. Applies inside a transaction: if anything fails (including the install), every modified file is restored and every file the run created is deleted. Ctrl+C does the same and exits with code 130.

Git safety: in a git repository with uncommitted changes it warns and asks first (default No); `--force` or `--yes` skips that question. Outside a git repository it warns once that the changes cannot be undone with git.

Available features:

| Feature | What it adds |
|---------|--------------|
| `tailwind` | `tailwindcss` + `@tailwindcss/vite` as devDependencies, the plugin in `vite.config.ts`, and `@import "tailwindcss";` at the top of the stylesheet imported by `src/main.tsx` |
| `zustand` | `zustand` as a dependency and `src/store/counterStore.ts` (only when the file does not exist) |
| `react-router` | `react-router-dom` as a dependency and `src/router.tsx` with a small `createBrowserRouter` example. `App.tsx` and `main.tsx` are not modified; the two imports needed to mount the router are printed |
| `eslint-prettier` | `prettier` + `eslint-config-prettier` as devDependencies, `.prettierrc` when no Prettier config exists, the `format` script, and `eslint-config-prettier` layered on top of an existing flat `eslint.config.js/mjs/ts` (an unreadable config is left untouched and instructions are printed) |
| `ai-rules` | `AGENTS.md` plus instruction files for the tools selected with `--tools` (see [AI-ready projects](#-ai-ready-projects)). Reuses the same plan/preview/apply/rollback flow |

If `vite.config.ts` does not use the expected `plugins: [...]` shape, the CLI does not guess: it skips that edit and prints the exact lines to add.

| Flag | Description |
|------|-------------|
| `--yes`, `-y` | Apply without asking (also skips the uncommitted-changes question) |
| `--dry-run` | Print the preview and exit 0 without writing or installing anything |
| `-p, --package-manager <npm \| pnpm \| yarn>` | Override the lockfile-based detection |
| `--skip-install` | Record the latest package versions in `package.json` instead of installing them |
| `--force` | Skip the uncommitted-changes confirmation |
| `--tools <list>` | For `add ai-rules`: `claude`, `gemini`, `copilot`, `cline`, `cursor`, or `all` (comma-separated) |

---

## 🤖 AI-ready projects

`devboiler` can write instruction files that tell AI coding assistants how a project is actually built, so they stop guessing about the stack, commands, and conventions.

```bash
# for a new project
devboiler create my-app --ai all

# for an existing Vite + React project
devboiler add ai-rules --tools claude,gemini,copilot,cline
```

Every run generates `AGENTS.md` — the shared instruction file — with a placeholder for you to describe the project, plus sections derived from real detection: React/Vite versions, TypeScript strictness, Tailwind v4, Zustand, React Router, the scripts that exist in `package.json` (using the detected package manager), the folders that exist, and conventions that are truly configured (such as the `@/*` alias). A section or bullet only appears when the project really has it. The file also tells the assistant to run the build and lint before declaring a task done, not to add dependencies without asking, not to edit lockfiles by hand, and to keep changes small.

| Tool | File | How it shares the rules |
|------|------|-------------------------|
| *(always)* | `AGENTS.md` | The cross-tool instruction file |
| `claude` | `CLAUDE.md` | Imports `@AGENTS.md` (Claude Code's documented import syntax) |
| `gemini` | `GEMINI.md` | Imports `@AGENTS.md` (Gemini CLI's `@file.md` import) |
| `copilot` | `.github/copilot-instructions.md` | Short summary plus a pointer to `AGENTS.md` |
| `cline` | `.clinerules/devboiler.md` | The same managed content as `AGENTS.md` |
| `cursor` | — | Cursor reads `AGENTS.md` from the project root, so no extra file is created |
| `all` | — | Every target above |

`--ai` without a value (and `add ai-rules` without `--tools`) uses Claude by default. `create --yes` without `--ai` still creates no AI files. In interactive `create`, one extra question asks whether to generate AI rules and then which tools to select.

**Refreshing.** Re-run `devboiler add ai-rules` to regenerate the files. Adding any other feature (`devboiler add zustand`, `devboiler add react-router`, …) also refreshes an existing `AGENTS.md` managed block as part of the same preview, confirmation, install, and rollback transaction.

**Editing safely.** When devboiler creates a file, the title, the one-line intro, and `AGENTS.md`’s “Project overview” section (with its placeholder) are written **above** the `<!-- devboiler:begin -->` marker. That area is yours: fill in the overview or add notes and no refresh will touch it. Everything between the markers is generated — Stack, Commands, Structure, Conventions, and Rules for the assistant — and is replaced when the file is refreshed. If a file already exists without markers, devboiler appends only the managed block at the end (it does not add an overview section) and never rewrites your existing content. If a file’s markers are broken — only one of the two markers, duplicated blocks, or reversed order — devboiler leaves that file byte-identical, prints a warning, and skips it instead of guessing. `--yes` and `--force` never override this: they only skip confirmations.

---

## ✅ Requirements

- Node.js `>= 22.12.0` — Node 18 and 20 are end-of-life and no longer supported. The CLI prints an upgrade message and exits non-zero on older releases.
- A supported package manager: npm (bundled with Node.js), pnpm, or yarn (Yarn 1 scaffolds through npx because its versioned `yarn create` cannot run a pinned release)
- Network access — scaffolding runs a pinned `create-vite` release (set `DEVBOILER_CREATE_VITE` to test another version, e.g. `latest`) and installs packages from the npm registry. Generated projects also pin `typescript-eslint` to a release that installs cleanly on Node 22.12.0.
- Optional: git — recommended for version control and reported by `devboiler doctor`

---

## 🧱 What it generates

Every project starts from the official `create-vite` React + TypeScript template. Its demo content is purged (default styling, demo components, and unused logo/icon assets), `@` path aliases are preconfigured, and the app is rebranded with a DevBoiler favicon and title:

```
my-app/
├── index.html                     # Rebranded title + favicon
├── public/
│   └── favicon.svg                # DevBoiler logo
├── src/
│   ├── App.tsx                    # Minimal starter (or routed dashboard)
│   ├── index.css                  # Empty (or Tailwind entry point)
│   ├── main.tsx
│   └── store/
│       └── counterStore.ts        # --add-zustand: typed example store
├── eslint.config.js               # --add-eslint-prettier: flat config (upstream rules + Prettier)
├── eslint.config.base.js          # --add-eslint-prettier: preserved upstream rules
├── .prettierrc                    # --add-eslint-prettier: formatting rules
├── package.json                   # `format` script added alongside Prettier
├── tsconfig.json                  # Project references
├── tsconfig.app.json              # Owns the `@/*` path mapping
├── tsconfig.node.json
└── vite.config.ts                 # `@/` alias; `@tailwindcss/vite` when enabled
```

Vite's default `oxlint` stack (or ESLint, when the feature is enabled) remains in place, so `npm run lint` and `npm run build` work out of the box.

Feature packages are placed accurately: runtime libraries (`zustand`, `react-router-dom`) go into `dependencies`, while build-time tooling (`tailwindcss`, `@tailwindcss/vite`, `prettier`, `eslint-config-prettier`) goes into `devDependencies`.

---

## 🔍 System Diagnostics

Verify your local machine environment is fully compatible and optimized before running a scaffold:

```bash
npx devboiler doctor
```

Only Node.js (`>= 22.12.0`) and npm are required. git, pnpm, and yarn are reported as optional — missing tools show up as warnings together with their install URL.

---

## 🎛️ Feature Matrix

Select your core engineering layers seamlessly via interactive prompts or headless CLI flags:

| Feature Layer | Selected Stack | Execution Blueprint |
|--------------|---------------|---------------------|
| Core | React + Vite + TypeScript | Pruned, blank functional container (Vite defaults purged) |
| Styling | Tailwind CSS v4 | Native `@tailwindcss/vite` compilation engine integrated directly into configuration |
| State | Zustand | Boilerplate-free global stores with cross-route state persistence |
| Routing | React Router | Clean, high-performance client-side route mappings |
| Linting | ESLint + Prettier | Pre-configured, unified code quality and formatting rule trees |

---

## 🔧 Headless Automation Flags

Skip the prompts entirely and spin up workspaces programmatically using inline flags:

```bash
devboiler create my-app \
  --add-tailwind \
  --add-zustand \
  --add-react-router \
  --package-manager npm
```

In any headless run (an `--add-*` flag or `--yes`), the package manager defaults to npm when `-p` is not given, and unspecified features stay off. For a zero-feature baseline without any prompts:

```bash
devboiler create my-app --yes
```

---

## 📋 Supported Execution Flags

| Flag | Description |
|--------|-------------|
| `-p, --package-manager <npm \| pnpm \| yarn>` | Explicitly target runtime executor (defaults to npm in headless runs) |
| `--yes`, `-y` | Skips all prompts non-interactively: npm (or `-p`) is used and no features are added unless `--add-*` flags are set — requires a project name |
| `--add-tailwind` | Injects the native Tailwind CSS v4 Vite compilation engine (installed as devDependencies) |
| `--add-zustand` | Initializes typed global store configurations |
| `--add-react-router` | Maps client-side application routes |
| `--add-eslint-prettier` | Injects linting and formatting rule trees (installed as devDependencies) |
| `--skip-install` | Scaffolds without installing anything: feature packages are recorded in package.json with their latest `^version` — run your package manager's install command afterwards |

---

## 💡 Philosophy

DevBoiler was designed around a simple principle:

> Generate only what developers actually need.

No hidden abstractions. No opinionated framework layers. No unnecessary dependencies. No vendor lock-in.

The generated project remains fully transparent, allowing developers to work directly with upstream tooling and official documentation while maintaining complete control over their codebase.

---

## 🤝 Contributing

Bug reports, feature ideas, and pull requests are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md) for the full guide and commit conventions.

Local development checks:

```bash
npm run build       # type-check and compile src/ to dist/
npm run lint        # ESLint over src/
npm test            # unit tests (Vitest, offline)
npm run test:watch  # unit tests in watch mode
npm run test:e2e    # full smoke test: build → npm pack → install the tarball → scaffold with every feature → build + lint the generated app (needs network)
```

CI runs the first three checks on Node 22.12.0, 22, and 24 (ubuntu-latest) plus Node 22 on windows-latest and macos-latest for every push to and pull request against `main`. The E2E smoke test runs on pull requests to `main` and weekly on Mondays as two jobs — one against the pinned `create-vite` release and one against `create-vite@latest` — catching upstream drift early.

---

## 📄 License

MIT License.

See the [LICENSE](LICENSE) file for details.