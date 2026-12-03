# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.3] - 2026-12-03

### Fixed
- **Packaging:** the DevBoiler logo is now bundled at `assets/devboiler.svg` (and declared in the npm `files` allowlist, resolved relative to the compiled output). Previously `devboiler create` crashed with an `ENOENT` when the CLI was installed from the npm registry, because the logo file was missing from the published package.
- Feature flags now come from the parsed CLI options instead of a raw `process.argv` scan: any `--add-*` flag skips the feature prompts entirely (unspecified features default to false), and the flags now keep working even when the project name is prompted interactively. Previously, `--add-*` flags were ignored when no name argument was provided.
- `-p, --package-manager` is honored in every mode instead of only in combination with `--add-*` flags (invalid values fail fast through Zod validation; the package manager prompt only appears when no `-p` was given).
- `devboiler doctor` now prints the correct Yarn install URL (`https://yarnpkg.com`) instead of the non-existent `yarnjs.com`, and `https://www.npmjs.com` for npm.
- Unused default assets from newer create-vite templates (`public/icons.svg`) are now removed together with the legacy ones (`public/vite.svg`, `src/assets/`), each guarded by an existence check so cleanup stays safe across create-vite releases.
- Generated projects now include a `format` script (`prettier --write .`) when the ESLint + Prettier feature is enabled, making the `npm run format` hint printed after scaffolding point at a real script.

### Changed
- Tailwind CSS integration upgraded to v4 via the native `@tailwindcss/vite` plugin — no more `tailwind.config.js`, `postcss.config.js`, or PostCSS dependencies.
- The ESLint + Prettier feature now requests create-vite's ESLint variant (`--eslint`) and layers `eslint-config-prettier` on top of the upstream flat `eslint.config.js` instead of generating a legacy `.eslintrc.cjs`.
- Path aliases are written into `tsconfig.app.json` (the file that owns `src/`'s compiler options in current templates), and `vite.config.ts` resolves the `@/` alias with `fileURLToPath`.
- The scaffold step passes `--no-interactive` to create-vite so it can never hang on its own install/dev-server prompts.
- Removed the unused `--template` option (React + Vite + TypeScript is the fixed stack) and dead helper methods from `PackageManagerService` (`isAvailable`, `detectAvailable`, `getInstallCommand`, `getAddCommand`).
- The CLI's own ESLint config moved from `.eslintrc.js` to `.eslintrc.cjs` (the package itself is ESM).

## [1.0.2] - 2026-06-10

### Fixed
- Help text now points to the correct repository URL (`github.com/natededev/devboiler-cli`).

## [1.0.1] - 2026-06-10

### Added
- `devboiler doctor` command that verifies Node.js `>= 18`, npm, pnpm, yarn, and git availability, distinguishing mandatory checks (Node.js, npm, git) from optional ones.

### Changed
- Documentation rebranded to DevBoiler with a standardized README and an internal architecture manifest.

## [1.0.0] - 2026-06-06

### Added
- Initial release: `devboiler create` scaffolding React + Vite + TypeScript projects via the official `create-vite` tool, with the base template de-bloated (default styling, demo assets, and demo components removed).
- Optional feature layers: Tailwind CSS, Zustand, React Router, and ESLint + Prettier.
- `@/` path alias configuration and a DevBoiler-branded favicon/title rebrand.
- Zod-validated interactive prompts (name, package manager, feature toggles).
- Rollback of partially generated projects when a scaffold step fails.