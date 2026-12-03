# DevBoiler CLI — Implementation Documentation

## Overview

DevBoiler is a zero-bloat project scaffolding CLI for React + Vite + TypeScript. It bootstraps projects via the official `create-vite` tooling and then applies progressive enhancement features on top of a de-bloated base.

> This document reflects the code as of v1.0.3.

## Core Philosophy

1. **Upstream-first:** DevBoiler shells out to `create-vite@latest` (React + TypeScript template) so the generated output always tracks the latest Vite defaults.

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
│   │   └── doctor.ts             # `doctor` environment diagnostics
│   ├── docs/
│   │   └── MANIFEST.md           # Internal architecture manifest
│   ├── schemas/
│   │   └── index.ts              # Zod validation schemas
│   ├── services/
│   │   ├── index.ts              # Barrel export
│   │   ├── ViteService.ts        # Scaffolds via create-vite
│   │   ├── FeatureService.ts     # Cleanup + feature injection
│   │   └── PackageManagerService.ts # Package installation
│   ├── types/
│   │   └── index.ts              # TypeScript type definitions
│   └── utils/
│       ├── index.ts              # Barrel export
│       ├── logger.ts             # Chalk-based logging
│       └── spinner.ts            # ora spinner wrapper
├── .eslintrc.cjs                 # ESLint config for the CLI's own source
├── .gitignore
├── .prettierrc.json
├── CHANGELOG.md
├── IMPLEMENTATION.md             # This file
├── LICENSE
├── README.md
├── package.json
└── tsconfig.json
```

## CLI Entry Point (`src/index.ts`)

Sets up Commander.js with:
- Program name `devboiler`, version read from `package.json`
- The `create` and `doctor` commands
- Help text with usage examples
- Auto-displays help when no arguments are provided

## Create Command (`src/commands/create.ts`)

### Command Options

| Flag | Description | Default |
|------|-------------|---------|
| `[name]` | Project name | Required or prompted |
| `-p, --package-manager <manager>` | npm, pnpm, or yarn | Prompted when absent |
| `--skip-install` | Skip the final dependency installation | `false` |
| `--add-tailwind` | Add Tailwind CSS v4 | `false` |
| `--add-zustand` | Add Zustand | `false` |
| `--add-react-router` | Add React Router | `false` |
| `--add-eslint-prettier` | Add ESLint + Prettier | `false` |

There is intentionally no `--template` option: React + Vite + TypeScript is the fixed stack.

### Input Resolution

1. **Project name** — taken from the argument, or prompted with live Zod validation.
2. **Package manager** — the `-p/--package-manager` flag applies in every mode; the prompt only appears when it was not provided. An invalid value fails fast through `packageManagerSchema` before any prompts.
3. **Features** — if **any** `--add-*` flag is present the run is fully headless: the four flags map directly to the feature set and unspecified ones default to `false`. With no `--add-*` flags at all, DevBoiler prompts for each feature toggle.

The resolved inputs are re-validated through `createOptionsSchema` before scaffolding starts.

### Workflow Steps

```
[1/4] Scaffolding React + Vite + TypeScript project
  → ViteService.scaffold(name, { eslint: addEslintPrettier })

[2/4] Configuring project
  → FeatureService.cleanupBaseTemplate()    (purge demo content + rebrand)
  → FeatureService.configurePathAliases()   (@/ import alias)

[3/4] Adding features
  → FeatureService.addTailwind()                (if --add-tailwind)
  → FeatureService.addZustand()                 (if --add-zustand)
  → FeatureService.addReactRouter[WithZustand]  (if --add-react-router)
  → FeatureService.addEslintPrettier()          (if --add-eslint-prettier)

[4/4] Installing dependencies
  → PackageManagerService.install()         (skipped with --skip-install)
```

### Error Rollback

If any step throws (a spawned command exits non-zero or a file operation fails), the command's `catch` block removes the partially created project directory and prints a readable error — generated projects never end up half-configured. `ZodError`s are rendered as readable validation messages. This cleanup covers runtime errors, not kill signals (Ctrl+C terminates the process before cleanup can run).

## ViteService (`src/services/ViteService.ts`)

Scaffolds the base project by spawning `create-vite@latest` directly, bypassing the `npm create` wrapper (whose install/dev-server prompts can hang the CLI):

| Package manager | Command |
|-----------------|---------|
| npm | `npx --yes create-vite@latest <name> --template react-ts --no-interactive [--eslint]` |
| pnpm | `pnpm dlx create-vite@latest <name> --template react-ts --no-interactive [--eslint]` |
| yarn | `yarn create vite@latest <name> --template react-ts --no-interactive [--eslint]` |

- `--no-interactive` prevents create-vite from prompting to install dependencies or start the dev server; DevBoiler owns installation and configuration afterwards.
- `--eslint` is passed only when the ESLint + Prettier feature is requested, so the template ships a flat `eslint.config.js` (newer create-vite releases otherwise default to Oxlint for React templates). Older create-vite releases ignore the flag harmlessly.
- Spawned with `stdio: 'inherit'` and `shell: true` on Windows so output flows to the user's terminal.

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

### `addTailwind()` — Tailwind CSS v4
- Installs `tailwindcss` + `@tailwindcss/vite` (the native Vite plugin — no PostCSS pipeline, no `tailwind.config.js`, no `postcss.config.js`).
- Programmatically injects `import tailwindcss from '@tailwindcss/vite'` and prepends `tailwindcss()` to the `plugins:` array of `vite.config.ts`.
- Overwrites `src/index.css` with `@import "tailwindcss";`.

### `addZustand()`
- Installs `zustand`.
- Creates `src/store/counterStore.ts` — a typed example store (count/increment/decrement/reset).

### `addReactRouter()` / `addReactRouterWithZustand()`
- Installs `react-router-dom`.
- Replaces `App.tsx` with a two-route dashboard (`/` and `/architecture`) styled with Tailwind classes when Tailwind is enabled, or clean classless HTML otherwise. When Zustand is also active, the composable layout wires the counter store across both routes (imported via `@/store/counterStore`).

### `addEslintPrettier()`
- The scaffold step has already produced create-vite's ESLint variant, so an upstream flat `eslint.config.js` exists.
- Installs only `prettier` and `eslint-config-prettier` as dev packages — upstream lint rules are preserved.
- Moves the upstream config to `eslint.config.base.js` and writes a new `eslint.config.js` that re-exports the base config with `eslint-config-prettier` appended (ESLint handles code quality; Prettier owns formatting).
- A defensive fallback generates the standard create-vite flat config (and installs its stack) when the template shipped without one.
- Writes `.prettierrc` (single quotes, ES5 trailing commas, 80-char width, LF, etc.).
- Adds a `"format": "prettier --write ."` script to the generated `package.json` so the `npm run format` hint printed after scaffolding refers to a real script.

## PackageManagerService (`src/services/PackageManagerService.ts`)

Two methods, both spawning with `stdio: 'inherit'` and `shell: true` on Windows:

- `install(cwd)` — `npm install` / `pnpm install` / `yarn install` in the project directory.
- `addPackages(packages, cwd, dev)` — `npm install [--save-dev]` / `pnpm add [-D]` / `yarn add [-D]`; a no-op for empty lists.

## Doctor Command (`src/commands/doctor.ts`)

Checks the local environment and renders a dashboard-style summary:

- **Checks (run concurrently via `Promise.all`):** Node.js version (must be `>= 18`), npm, git, pnpm, yarn.
- **Mandatory checks:** Node.js, npm, git — any failure yields a hard error verdict. pnpm and yarn are optional and only produce a soft `Not installed (optional)` notice.
- Missing package managers are reported with their correct install URLs: `https://pnpm.io/installation`, `https://yarnpkg.com`, `https://www.npmjs.com`.
- Binary discovery uses `where` on Windows and `which` elsewhere.

## Schemas (`src/schemas/index.ts`)

- `projectNameSchema` — non-empty, max 214 chars, `^[a-zA-Z0-9-_]+$`.
- `packageManagerSchema` — `z.enum(['npm', 'pnpm', 'yarn'])`.
- `createOptionsSchema` — name + package manager (default `npm`) + `skipInstall` + the four feature flags, all with defaults.
- `validateProjectName(name)` — safe-parses and returns `{ valid, error? }` for live prompt validation.

## Types (`src/types/index.ts`)

`PackageManager`, `FeatureFlags`, `CreateProjectConfig` (name / packageManager / skipInstall), `ProjectConfig` (config + feature flags), `DoctorCheckResult`.

## Utilities (`src/utils/`)

- `logger` — chalk-based, emoji-free: `success` / `error` / `warning` / `info` / `log` / `step` / `header` / `command` / `link`.
- `Spinner` / `createSpinner()` — thin ora wrapper (`start` / `update` / `succeed` / `fail` / `stop` / `isActive`).

## Build & Development

```bash
npm install           # Install CLI dev dependencies
npm run build         # tsc → dist/
npm run dev           # tsc --watch
npm run clean         # rimraf dist/
npm run lint          # eslint src --ext .ts
npm run format        # prettier --write src/**/*.ts
npm pack              # Build the installable tarball
```

### Local end-to-end testing

```bash
npm pack                                # produces devboiler-<version>.tgz
npm install -g ./devboiler-1.0.3.tgz    # simulate a registry install
devboiler create test-app --add-tailwind --add-zustand --add-react-router --add-eslint-prettier
devboiler create test-app --skip-install # interactive: prompts PM + features
devboiler doctor
npm uninstall -g devboiler               # cleanup
```

## Dependencies

### Production (used by the CLI itself — never added to generated projects)

| Package | Purpose |
|---------|---------|
| `chalk` (v5, ESM) | Colored terminal output |
| `commander` (v12) | CLI framework |
| `fs-extra` (v11) | Enhanced file system operations |
| `ora` (v5) | Loading spinners |
| `prompts` (v2) | Interactive prompts |
| `zod` (v3) | Schema validation |

### Development

`typescript` v5, `@types/node`, `@types/fs-extra`, `@types/prompts`, `eslint` v8 + `@typescript-eslint/*`, `rimraf`, `prettier` v3.

### Packaging

The published package contains `dist`, `bin`, `assets`, `README.md`, `LICENSE`, and `CHANGELOG.md` (see the `files` array in `package.json`). `engines.node` is `>=18`. The logo consumed at runtime lives at `assets/devboiler.svg` and is resolved relative to the compiled code.

## Known Limitations

- No automated tests yet (a Vitest setup is the recommended next step).
- A fully headless "all features off" run is currently not expressible: omitting every `--add-*` flag always drops into the interactive feature prompts (in non-TTY environments, `prompts` cannot run interactively).
- `--skip-install` skips only step 4; feature packages are still installed individually during step 3.
- Rollback covers thrown errors only; there is no SIGINT (Ctrl+C) handler, so a manual interrupt leaves the partial directory in place.

## Future Extensibility

The service-based architecture enables:

- **New features** — add an entry to `FeatureService.getFeatureConfigs()` plus an `addX()` method, and a matching `--add-x` flag in `create.ts`.
- **New stacks** — a new service class alongside `ViteService` (the CLI would grow a stack selector flag).
- **Plugin / config system** — a `.devboilerrc` config file and/or lifecycle hooks (`beforeCreate` / `afterCreate`).
- **Template files** — the string snippets in `FeatureService` could be moved to static template files, trading the current zero-artifact approach for easier diffing and review.