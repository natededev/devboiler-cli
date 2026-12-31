# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.4.1] - 2026-12-30

### Changed
- **Em dashes are gone from everything the tool prints and everything the repository presents to readers.** The README, `CONTRIBUTING.md`, `IMPLEMENTATION.md`, `src/docs/MANIFEST.md`, every user-facing CLI string, the generated AI rule files, and the generated app templates were rewritten with natural punctuation: clause-joining dashes became periods or semicolons, label-style dashes became colons, and the Commands and Structure bullets in `AGENTS.md` now separate the command from its description with a colon (`npm install`: install dependencies). Code, flags, check ids and behavior are unchanged. Historical entries in this file were left as written because several quote past output, and the two README table cells that use a dash as an empty-value placeholder stay. The tests and scripts asserting the changed strings were updated (`src/features/ai-rules.test.ts`, `scripts/e2e.mjs`), `scripts/demo-gif.py` now expects the reworded dry-run closing line, and the README recording was regenerated from the new output.
- **`tsconfig.json` no longer sets `esModuleInterop` or `allowSyntheticDefaultImports`.** Both are deprecated as of **TypeScript 7.0**, where they are always enabled (the tsconfig reference states it for each option); TypeScript 6.0 already rejects `esModuleInterop: false` / `allowSyntheticDefaultImports: false` with `TS5107 … is deprecated and will stop functioning in TypeScript 7.0`, and TypeScript 7 turns that into `TS5108 … has been removed`. This project builds with TypeScript 5.9.3 (`^5.6.2`), which accepts them silently, so the project's own `tsc` never complained — the "This compiler option is deprecated" squiggle came from the editor's newer TypeScript and from the tsconfig JSON schema, which tags both options with that message.
- Removing them loses nothing: `module` and `moduleResolution` stay `NodeNext`, which implies both, and `tsc --showConfig` still resolves `esModuleInterop: true` and `allowSyntheticDefaultImports: true` without them. Verified: the 132 files emitted to `dist/` are byte-for-byte identical to the previous build, `npm run build`, `typecheck`, `lint` and `test` (195) pass, `bin/devboiler.js --version` and `doctor --json` still run as ESM on Node 22.18.0 (`dist/index.js` opens with `import`, and it contains no `require(`, `__importDefault` or `__importStar`), and `npm run test:e2e` passes. No `ignoreDeprecations`, no TypeScript upgrade, and no change to `module`/`moduleResolution`.

### Dependencies
- **The dev-only audit findings are gone: `npm audit` and `npm audit --omit=dev` both report `found 0 vulnerabilities`** (previously 11 — 9 moderate, 2 critical, all from dev tooling). These are the exact advisories listed as "deliberately deferred" under 1.3.0. The three direct dev dependencies responsible were upgraded one at a time, running `npm run build`, `npm run typecheck`, `npm run lint` and `npm test` (195 tests) after each. `npm audit fix --force` was not used, and no test was removed or weakened.
  - `vitest` `^3.2.7` → `^5.1.2`: `@vitest/mocker` (GHSA-82fw-gwwq-j7x9 path traversal / arbitrary file read, GHSA-qxg6-89mg-rqv8 code injection via manual mock registration) and `tinypool` (GHSA-5gmw-xhrv-c9v3, GHSA-85c8-ppgw-ccpr prototype-pollution gadget to RCE). v5 no longer depends on `tinypool` at all, so it left the tree.
  - `rimraf` `^5.0.5` → `^6.1.5`: `glob` (GHSA-3g3m-2fjr-6pw4 AbortSignal cancellation bypass) and `minimatch` (GHSA-g3hv-75wg-m249 globparts amplification, GHSA-c859-jr93-m5j4 `escape()` mismatch). The `glob` → `minimatch` chain now resolves `glob` 15 / `minimatch` 11 (patched) instead of `glob` 10 / `minimatch` 9.
  - `@typescript-eslint/eslint-plugin` + `@typescript-eslint/parser` `^7.18.0` → `^8.76.0`: the same `minimatch` advisories, via `@typescript-eslint/typescript-estree`, which now depends on `minimatch` `^11.0.1`.
- Only releases at least 14 days old were taken: `rimraf` 6.1.6 (2026-12-20) and 6.1.7 (2026-12-29), `@typescript-eslint/*` 8.77.0–8.79.0 (2026-12-21 to 2026-12-28) and `vitest` 5.2.0-beta.* were skipped. `vitest` 5.1.2 (2026-11-25) and `rimraf` 6.1.5 (2026-12-12) are the newest qualifying releases; `@typescript-eslint/*` 8.76.0 (2026-12-14) is the newest one in its 14-day window.
- Compatibility was checked against this repository's own floor and toolchain, not just assumed: all three support `engines.node` `>=22.18.0` (`vitest` 5 needs `^22.12.0 || ^24 || >=26`, `rimraf` 6 needs `20 || >=22`, `@typescript-eslint` 8 needs `^18.18 || ^20.9 || >=21.1`). `@typescript-eslint` 8.76.0 still declares the peer range `eslint ^8.57.0 || ^9.0.0 || ^10.0.0` and `typescript >=4.8.4 <6.1.0`, so the existing ESLint 8.57.1 + TypeScript 5.9.3 stay supported, and its legacy `.eslintrc` presets `plugin:@typescript-eslint/recommended`, `/strict` and `/disable-type-checked` still exist (`.eslintrc.cjs` is unchanged). Type-aware linting was re-verified with a probe: `no-explicit-any` (warn) and `no-floating-promises` (error) both still fire.
- **`vite` is now an explicit dev dependency (`^8.4.4`).** Vitest 5 stopped bundling Vite and made it a required peer (`^6.4.0 || ^7.0.0 || ^8.0.0`), so depending on it implicitly was no longer possible without picking a version in the lockfile by accident. It is pinned to 8.4.4 (2026-12-15, 15 days old) rather than the 8.4.5/8.4.6 releases from the last 14 days.
- Vitest 5 migration checked against the upstream guide: Node >= 22.12 and Vite >= 6.4 (met), `vite` peer (above), `vitest/coverage`, `/reporters`, `/environments`, `/snapshot`, `/runners`, `/suite` and `vitest/mocker` entry points removed (the suite only imports from `vitest`), and `clearMocks` now defaults to `true`. The suite needs no config or test change: `vitest.config.ts` and all 195 tests pass unchanged, with no cross-test mock history being relied on. `expect` is still imported from `vitest`. `testNamePattern` now joins suite and test name with ` > `, which only affects the `-t` filter.
- rimraf 6 keeps a `rimraf` binary (`dist/esm/bin.mjs`) and a dual ESM/CJS export map, so `npm run clean` / `prepublishOnly` (`rimraf dist`) work unchanged — verified by running `npm run clean` (which removed `dist`) and rebuilding.
- TypeScript is unchanged (`^5.6.2`, resolving 5.9.3) and ESLint is unchanged (`^8.57.0`, resolving 8.57.1); no rule was disabled and no `eslint-disable` was added.

## [1.4.0] - 2026-12-29

### Added
- **`devboiler doctor` now checks the project as well as the machine.** Inside a Vite + React project it adds exactly five read-only checks; the existing Node.js, npm, pnpm, yarn and git checks are unchanged, and outside such a project doctor prints exactly what it printed in 1.3.x (the five checks are reported as `not-applicable` in `--json`).
  1. `project.ai-rules-outdated` — the devboiler-managed block no longer matches the project. The expected content comes from the same planner `devboiler add ai-rules` uses (`planAiRulesFiles`), so the comparison is exact, and a file whose block is already current is never reported.
  2. `project.ai-rules-markers` — a lone begin or end marker, duplicated blocks, or reversed order (`inspectManagedMarkers`), which is what makes `add ai-rules` skip a file.
  3. `project.lockfiles` — more than one of `package-lock.json`, `pnpm-lock.yaml` and `yarn.lock` exists (`LOCKFILES`), so two installers can disagree about versions.
  4. `project.tailwind` — Tailwind v4 is installed but `@tailwindcss/vite` is not registered or the entry stylesheet does not `@import "tailwindcss"`.
  5. `project.alias` — `@/*` is declared in the tsconfig `paths` or `'@'` in Vite `resolve.alias`, but not in both.
- **Every finding carries a plain explanation and a ready-to-paste fix prompt for a coding agent**, printed under the row and exposed as `fix` in the JSON report. doctor applies none of them: it writes no file, installs nothing and spawns no package manager.
- **`devboiler doctor --json`** prints the full report (environment and project) as JSON and nothing else on stdout — no banner, no spinner, no colours. The payload has `schemaVersion`, `project` (`root`, `isViteReactProject`, `packageManager`), `checks[]` and `summary` counts, plus `error` when doctor itself crashes. Check ids are stable: `env.node`, `env.npm`, `env.pnpm`, `env.yarn`, `env.git`, `project.ai-rules-outdated`, `project.ai-rules-markers`, `project.lockfiles`, `project.tailwind`, `project.alias`. Statuses are `pass`, `warn`, `fail`, `could-not-check` and `not-applicable`.
- **`could not check` instead of a guess.** A config that cannot be read (EACCES, a directory where the file should be, ...) is reported as `could-not-check`, and so is the Tailwind CSS side when `src/main.tsx` imports no stylesheet, because then the entry stylesheet cannot be confirmed. Configs are read as text, so tsconfig comments keep working.
- **False-positive guards for legitimate setups:** a PostCSS Tailwind install (`tailwindcss` v3, or `@tailwindcss/postcss` with a postcss config) is `not-applicable` rather than "plugin missing"; `vite-tsconfig-paths` counts as declaring the alias in Vite; a hand-written `AGENTS.md` without devboiler markers is not "out of date"; a project without a tsconfig cannot have an alias mismatch.
- 39 new unit tests (185 total): passing, failing and unreadable cases for each check, no false positives on freshly created projects with each feature, stable ids and order, a "never changes a file" snapshot test, and the JSON/exit-code contract.
- **E2E now covers doctor.** Scenario 1 runs `doctor --json` on the fully featured app (every project check `pass` or `not-applicable`, exit 0), then adds a `yarn.lock` and asserts `project.lockfiles` becomes `fail`, exit code 1, a fix prompt naming the file, and that the project stayed byte-identical. Scenario 3 asserts the AI checks pass after `add react-router` refreshed `AGENTS.md`.

### Changed
- **`doctor` exit codes.** `0` when no check failed, `1` when at least one did. `warn` (a missing optional tool such as git or pnpm), `could-not-check` and `not-applicable` never change the exit code. Before 1.4.0 doctor always exited 0, even when a mandatory tool was missing.
- **Vite config detection is no longer limited to `vite.config.ts`.** `tailwindFeature.detect()` and the doctor checks read `vite.config.ts`, `vite.config.mts`, `vite.config.js` and `vite.config.mjs` (`findViteConfig()`), so a renamed config is not reported as "missing". `add tailwind` still writes `vite.config.ts` only.
- `TSCONFIG_CANDIDATES`, `LOCKFILE_MANAGERS`, `lockfileFor()` and `findInstalledTailwindPackage()` are exported so doctor reuses the exact detection `create`, `add` and the AI-rules generator already use.

### Dependencies
- `chalk` `^6.0.1` (was `^5.3.0`) and `ora` `^10.0.0` (was `^5.4.1`), plus `prettier` 3.10.3 (was 3.8.3, dev dependency).
- Verified on Windows (win32, Node.js 24.24.0) after the upgrades: chalk 6 still auto-detects colour support (level 0 when stdout is a pipe — piped output carries no ANSI codes — and the usual SGR codes at level 1), every style used by the logger works (`red`/`green`/`yellow`/`blue`/`cyan`/`bold`/`dim`/`underline`/`whiteBright`), and ora 10 still renders frames for `spinner: 'dots'`, accepts `text` updates, `succeed`, `fail` and `stop`. Two visible changes on this platform: ora 10 falls back to the ASCII `line` spinner and log-symbols prints `√` instead of `✔` when Unicode support is not detected (non-TTY capture / no `WT_SESSION`), and ora 10 installs write hooks while a spinner runs, so doctor now uses one spinner for the whole run instead of two.

### Fixed
- **`add` now refreshes every devboiler-managed AI file, not only `AGENTS.md`.** `planAgentsRefresh()` used to regenerate `AGENTS.md` and leave the Cline mirror (`.clinerules/devboiler.md`, which carries the same generated facts) stale, so `doctor` would immediately report `.clinerules/devboiler.md` as out of date after a normal `add react-router`. It now re-plans every instruction file the project already has, through the shared `detectAiTargets()` probe, still creates nothing, still leaves hand-written files without markers alone, and still reports broken markers instead of rewriting them. New test: “refreshes every existing managed file, not only AGENTS.md”.
- `AGENTS.md` refreshes and `doctor` agree on the package manager: both read the lockfile through `detectPackageManager()`, so a block generated after `add` is not immediately reported as out of date.
- **The lockfile fix prompt no longer picks a package manager for you.** It used to read "I want to use npm (devboiler detects it from package-lock.json)", which was an assumption, not a decision. It now uses the `packageManager` field of `package.json` (`"pnpm@9.1.0"`): with it, the prompt keeps that manager's lockfile and deletes the others; without it, the prompt tells the agent to ask which package manager to use *before* deleting any lockfile, then to record the answer in the `packageManager` field. A value devboiler does not support (e.g. `bun@1.1.0`) is treated like no declaration. The failing row states which case applies, so the row and the prompt always agree; `package-lock.json` existing is never read as a choice. `project.packageManager` in the JSON report keeps its documented meaning (the lockfile detection shared with `add`), because the AI-rules comparison depends on it.
- **A project check doctor could not run is never reported as a pass.** The last line of the project dashboard now says `1 of 5 project checks could not be checked` (with the real counts) whenever a check is `could-not-check`, and a failing check no longer hides the unverified ones (`1 project check failed and 2 of 4 could not be checked`). The exit code stays `0`, because doctor did not verify a problem. The wording lives in `projectVerdict()` (`src/doctor/report.ts`) so it is unit-tested.
- 9 new unit tests (195 total): the lockfile prompt with a declared `packageManager`, without one, and with a manager devboiler does not support; the wording of the failing row; and `projectVerdict()` for a clean run, a `could-not-check`, and a failure combined with unverified checks (exit code still `0`). E2E scenario 1 also asserts that the lockfile prompt sends the agent to the user and that an unverifiable Tailwind check is reported as `could not be checked` with exit 0.

## [1.3.1] - 2026-12-27

### Changed
- **README rewritten in plain language for React developers.** It now explains, in this order: what the tool does in one sentence, a recording of `add --dry-run`, quick start and what `create` produces, `add` on an existing project (preview, confirmation, rollback, git warnings), the AI instruction files, what devboiler will not do, every command and flag with exit codes, requirements (Node.js >= 22.18), contributing, security and license. Marketing terms from the old page are gone, and each command and behaviour described was run or checked against the source.
- **Absolute promises in the README were narrowed to what the code and tests prove.** "What devboiler will never do" is now a table where each row cites the function or the named test that enforces it. Statements that were not fully true are fixed: the tool installs the template's dependencies plus the selected features (not only "what you selected"); `add` writes the plan before any file, but a successful install rewrites `package.json` and the lockfile beyond the printed diff; `add react-router` only creates `src/router.tsx` and leaves `App.tsx`/`main.tsx` alone rather than "never replacing a file you have"; `node_modules` is not restored by a rollback; the Commands block lists six known script names, not "only the scripts present"; and the `--yes`/`--force` sentence no longer claims they only skip questions. The Node.js requirement paragraph now states only what devboiler enforces (`engines.node` plus the startup check): the earlier "the pinned create-vite needs 22.18" rationale could not be reproduced from the published package — create-vite 9.4.2 declares no dependencies, allows `^20.19.0 || >=22.12.0`, and its published files contain no `hashery` reference.
- **The `add` section states that installs change `package.json` and the lockfile beyond the displayed diff**, that those files are snapshotted for rollback, and that `--skip-install` rewrites `package.json` itself.
- **“What devboiler will not do” is nine plain-language bullets again instead of a table.** Every limitation and caveat stays: no unrequested packages, no writes before the `add` preview, no overwriting the example files, no edits to user text outside the AI markers, no edits to configs it cannot parse, no `node_modules` restore, no git command that changes the repository, no code or telemetry upload, no global installs. The function and test references moved to `IMPLEMENTATION.md` (“Limits and Where They Are Enforced”) and the README links to that section.
- **`IMPLEMENTATION.md` records why Node.js >= 22.18 is required**, which the previous commit had to drop for lack of evidence. The pin is not create-vite's: `create-vite` 9.4.2 declares no dependencies, allows `^20.19.0 || >=22.12.0`, and ships no `hashery`. Its `--eslint` variant writes ESLint 10 into the generated project (`eslint ^10.17.0`), and ESLint 10's copy of `hashery` 3.0.6 (via `file-entry-cache` → `flat-cache` → `cacheable` → `@cacheable/utils`) declares `node >=22.18`. Reproduced from a fresh `npm install eslint@10` on 2026-12-27; the section includes the command and output. `src/docs/MANIFEST.md` no longer claims package-manager spawns use shell mode on Windows, and the corresponding `shell: true` sentence in `IMPLEMENTATION.md` now matches the cross-spawn change from 1.3.0.
- **`assets/devboiler-add.gif` is now embedded in the README** (absolute `raw.githubusercontent.com` URL, so it renders on npm and GitHub). It is a 14-second recording of `devboiler add tailwind --dry-run` in a project that already has a devboiler `AGENTS.md`, showing the planned packages, the diffs for `vite.config.ts` and `src/index.css`, and the `AGENTS.md` update.
- The GIF is produced by the new `scripts/demo-gif.py`: it builds and packs the CLI, installs the tarball into a temporary prefix, scaffolds a demo project with `--ai claude --skip-install`, commits it so the run starts clean, captures the real dry-run output with ANSI colours, and renders it with Pillow. The transcript is real output, the prompt is a fixed `~/demo/shop-app`, and the script refuses to write a GIF if the capture contains a machine path or the account name.

### Fixed
- **`AGENTS.md` names the linter the `lint` script actually runs.** The Commands section said `` `npm run lint` — run ESLint `` for every project, including create-vite's default Oxlint template. It now reads `run oxlint`, `run ESLint`, or the neutral `run the linter` when the command is neither, for both a new file and a refreshed managed block. Covered by three new tests (`describeLintScript`, content generation, and a refresh where an existing block is updated after the script changes); the suite is now 146 tests.
- `AGENTS.md` no longer reports `Tailwind CSS v0` after `devboiler add tailwind`. `overlaySnapshot()` used to invent `^0.0.0` for packages that are about to be installed, so the generated Stack line derived major 0 — both in the preview and in the file that was written. Planned packages now record `*`, which parses as "no known major" and lets the facts fall back to the documented Tailwind v4 default. Preview and written block still come from the same content. Regression test added.

## [1.3.0] - 2026-12-27

### Changed
- **Node.js requirement raised to `>= 22.18.0`.** Node 18 and 20 are end-of-life, and the pinned `create-vite` 9.x release depends on `hashery`, whose engine range is `>=22.18`. `engines.node` is now `>=22.18.0`, `devboiler doctor` checks the full 22.18.0 baseline instead of a major version, and the CLI refuses to start on older releases: it prints `DevBoiler requires Node.js >= 22.18.0. You are running <version>. Upgrade from https://nodejs.org/en/download` and exits with code 1.
- **No more shell-backed spawns (fixes Node's DEP0190 warning).** `create-vite`, the package-manager installs/adds, the `yarn --version` probe, `npm view` lookups, the doctor's `where`/`which` and `--version` probes, and the Windows `taskkill` cleanup now all go through `cross-spawn` ^7.0.6 with no `shell` option. cross-spawn resolves the `.cmd` shims itself, so arguments are never concatenated into a command line: paths and project names containing spaces work, and Node 24 no longer prints `[DEP0190] DeprecationWarning: Passing args to a child process with shell option true`. Ctrl+C handling, child-process tracking, rollback, and exit codes are unchanged (see the new registry test).
- **`DEVBOILER_CREATE_VITE` is validated.** Only a plain version (`9.4.2`, `v9.4.2`, `9.4.2-beta.1`) or an npm dist-tag (`latest`, `next`, `beta`) is accepted; ranges (`^9`, `>=9`), npm specs, paths, and values with spaces or shell metacharacters are rejected before any prompt with `Invalid DEVBOILER_CREATE_VITE value "<value>". Use a plain version (e.g. 9.4.2) or a dist-tag (e.g. latest, next, beta).` and exit code 1.
- `create-vite` is pinned to `9.4.2` (React 19 + Vite 8 templates) instead of resolving `@latest` on every run. Set `DEVBOILER_CREATE_VITE` to any version or dist-tag to test another release, e.g. `DEVBOILER_CREATE_VITE=latest devboiler create my-app`.
- **Removed the `typescript-eslint` 8.55.0 downgrade.** It only existed to keep create-vite 8's ESLint 9 template installable on Node 22.12: create-vite 9.4.2's ESLint template ships ESLint 10 with `typescript-eslint` 8.x, which supports the new floor. `PINNED_TYPESCRIPT_ESLINT_VERSION`, `FeatureService.pinNodeCompatibleTooling()`, its call in `create`, and the four unit tests that covered it are gone; generated projects keep the template's own range.
- Generated projects now always enable TypeScript strict mode during `create` (the template already does; devboiler enforces it textually without touching comments). `add` never changes an existing project's tsconfig.
- `create` prints the exact scaffolder version (`Scaffolding with create-vite@<version>`) so the pin is visible for every package manager.
- Yarn scaffolding now works and stays pinned: `yarn dlx create-vite@<version>` on Yarn 2+, and an `npx` fallback on Yarn 1, whose versioned `yarn create <pkg>@<version>` shim cannot execute. Dependencies are still installed with the selected package manager.
- CI now runs on Node 22.18.0, 22, 24, and 26 (Linux) plus Node 24 on Windows and macOS. The weekly E2E workflow runs two jobs on Node 24, one against the pinned `create-vite` and one against `latest`.
- CI and E2E workflows now use `actions/checkout@v7` and `actions/setup-node@v7`.
- Known, deliberately deferred: `npm audit` still reports 11 dev-only advisories that need breaking upgrades — `vitest` 3 → 5 (`tinypool`, `@vitest/mocker`), `rimraf` 5 → 6 (`glob`, `minimatch`), and `@typescript-eslint/*` 7 → 8 (`minimatch`). Production dependencies are clean.

### Fixed
- `devboiler add ai-rules` (and the automatic `AGENTS.md` refresh after later `add` runs) never destroys user-written text. Hand-written files without markers still get the managed block appended; files with a valid block only have the block replaced; and files with broken markers — a lone begin or end marker, duplicated blocks, or reversed order — are now skipped byte-identically with a warning instead of being appended to or partially rewritten. `--yes` and `--force` do not bypass this.
- `devboiler add ai-rules` now exits non-zero with a clear message when nothing was written because every target had broken devboiler markers. When at least one file is written and others are skipped, it still exits 0 and prints the warnings for the skipped files.
- Managed blocks now use the file's line endings, so CRLF files stay CRLF instead of gaining a mixed-ending block.
- The dry-run preview and the written file always match: both come from the same computed content, including the line-ending choice.
- The E2E smoke test now asserts the generated project's effective TypeScript config has `strict: true` and that an implicit-any file fails to compile.
- The `add react-router` example now renders route elements inline instead of defining local components, so create-vite's React templates (which enable `react-refresh/only-export-components` in both the Oxlint and ESLint variants) pass `npm run lint`.

### Added
- Regression tests for the Node.js baseline, the create-vite command for npm/pnpm/yarn (classic and berry), the `DEVBOILER_CREATE_VITE` override and its version/dist-tag validation, spawns never using a shell (cross-spawn is mocked and its options are asserted), child-process tracking and interrupt cleanup against a real process, strict-mode enforcement, and AI-rules safety: hand-written `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `.github/copilot-instructions.md`, and `.clinerules/devboiler.md`; valid blocks in every target; broken and duplicated markers; partial and full skips (exit codes); dry-run with broken markers; CRLF; `--force`; preview-equals-write; and the auto-refresh path. 142 unit tests total.
- The E2E smoke test now works in install and workspace folders whose names contain spaces, and every DevBoiler invocation is asserted to print no `DEP0190` deprecation warning.
- `DEVBOILER_CREATE_VITE` is documented in the README and CONTRIBUTING guide.

### Security
- `zod` upgraded from `^3.22.4` to `^4.6.7`, which fixes GHSA-mrhx-c7xc-m3w5 (memory exhaustion while validating oversized constrained collections). `npm audit --omit=dev` now reports zero vulnerabilities. Validation rules, exit codes, and user-facing messages are unchanged: the Zod 4 defaults that changed are pinned with explicit error maps (`invalid_string` → `invalid_format` is internal only, and `devboiler add -p bun` still prints `Invalid enum value. Expected 'npm' | 'pnpm' | 'yarn', received 'bun'`), and `validateProjectName` reads `issues` instead of the removed `errors` accessor.
- `npm audit fix` (no `--force`) updated the vulnerable transitive dev dependencies `brace-expansion` 2.1.8 / 1.1.22, `js-yaml` 4.3.3, and `semver` 7.8.6.
- Added `SECURITY.md`, which points at GitHub private vulnerability reporting for the repository instead of public issues.

## [1.2.0] - 2026-12-27

### Added
- AI-ready projects. `devboiler create --ai [tools]` and `devboiler add ai-rules [--tools ...]` generate `AGENTS.md` plus tool-specific instruction files: `CLAUDE.md` (imports `@AGENTS.md`), `GEMINI.md` (imports `@AGENTS.md`), `.github/copilot-instructions.md` (short summary + pointer), and `.clinerules/devboiler.md` (same managed content). Cursor reads `AGENTS.md` directly, so no extra file is created.
- Content comes from real project facts: React and Vite majors, TypeScript strictness, Tailwind v4 (and the absence of `tailwind.config`), Zustand, React Router, Prettier/ESLint, the scripts that exist in `package.json` with the detected package manager, folders that exist, and the `@/*` alias. Sections and bullets only appear when the corresponding fact is true.
- Managed block (`<!-- devboiler:begin -->` / `<!-- devboiler:end -->`): re-runs replace only the block, a file without markers gets the block appended, and user text outside the markers is never rewritten. A second run produces no diff.
- User-owned content stays outside the block: on creation, `AGENTS.md` writes its title, intro, and “Project overview” section (with the placeholder) before the markers, and tool files do the same with their intro text. Editing the overview survives re-runs and auto-refresh; only the generated facts inside the markers change.
- Auto-refresh: after a successful `devboiler add <other feature>`, an existing `AGENTS.md` managed block is regenerated from the post-apply project state and merged into the same plan, preview, confirmation, transaction, and rollback.
- `add ai-rules` uses Claude by default, shows a multi-select when `--tools` is omitted and `--yes` is absent, and prints that Cursor reads `AGENTS.md`.
- Interactive `create` gained one question (“Generate AI assistant rules?”) with a tool multi-select. `--ai` alone selects the default tools; `--yes` without `--ai` still creates no AI files.
- 26 new offline Vitest cases (85 total) and a third E2E scenario: `create ai-app --yes --add-tailwind --add-zustand --ai claude,gemini,copilot,cline`, verify the generated files and facts, edit the Project overview, `add react-router --yes`, confirm the overview survived and `AGENTS.md` mentions the router, then build and lint.

### Fixed
- The alias convention no longer shows an invented `@/components/Button` example. It uses `@/store/counterStore` only when that file exists, otherwise it simply states that `@/` maps to `src/`.
- Test files are now type-checked too: `npm run typecheck` uses `tsconfig.typecheck.json`, and CI runs it before the unit tests. Tests and the typecheck config remain outside the npm tarball.

### Changed
- `devboiler create` progress now includes a “Generating AI assistant rules” step when `--ai` is used, and the summary lists the selected tools.
- `devboiler add` help, README (“AI-ready projects”), `MANIFEST.md`, and `IMPLEMENTATION.md` document the new feature, managed block, and refresh behavior.

## [1.1.0] - 2026-12-27

### Added
- `devboiler add <feature>` for existing Vite + React + TypeScript projects, with `tailwind`, `zustand`, `react-router`, and `eslint-prettier` features.
- Two-step flow: `plan()` reads the project and returns packages to install plus files to create/modify (with before/after contents); `apply()` performs the plan. The preview is generated from that plan.
- Colored unified diffs and package/file lists before anything is written, with an `Apply these changes? (y/N)` confirmation (default No).
- `--dry-run` (preview only, writes and installs nothing), `--yes` / `-y` (skip confirmation), `-p, --package-manager` (override lockfile detection), `--skip-install` (record latest package versions instead of installing), and `--force` (skip the uncommitted-changes question).
- Project detection: the current folder must contain a `package.json` listing `react` and `vite`; the package manager is read from `package-lock.json`, `pnpm-lock.yaml`, or `yarn.lock`, falling back to npm.
- Git safety: uncommitted changes trigger a warning and a default-No confirmation; outside a git repository the CLI warns once that changes cannot be undone with git.
- Already-present detection per feature (package in `package.json`, plugin in `vite.config.ts`, or the generated file already exists) so a repeated run is a no-op that exits 0.
- Transactional apply: original file contents (including `package.json` and lockfiles) are kept in memory; any failure restores them, deletes files the run created, and exits 1. Ctrl+C/SIGTERM rolls back the same way and exits 130.
- Feature registry under `src/features/` (`detect()` / `plan()` per feature) plus 33 offline Vitest cases covering plans, detection, dry-run, and rollback.
- The E2E smoke test now runs a second scenario: `create base --yes`, verify `add tailwind --dry-run` writes nothing, `add tailwind --yes`, `add zustand --yes`, then `npm run build` and `npm run lint`.
- Automated unit test suite built on Vitest (`npm test`, `npm run test:watch`), covering the project-name and package-manager validation schemas, base-template cleanup (demo file removal, favicon stamping, rebranded title), the generated `format` script, dependency placement (`dependencies` vs `devDependencies`), and `@/*` tsconfig alias patching. Tests run offline against temporary fixture directories in `os.tmpdir()` and are excluded from the compiled output and the npm package.
- End-to-end smoke test (`npm run test:e2e`, deliberately separate from `npm test`): builds the CLI, packs it, installs the tarball into a temporary directory, scaffolds a project headlessly with every feature enabled, then builds and lints the generated app.
- GitHub Actions CI (`.github/workflows/ci.yml`): build, lint, and unit tests on pushes to and pull requests targeting `main` — Node 20 and 22 on ubuntu-latest, plus Node 22 on windows-latest.
- Weekly E2E workflow (`.github/workflows/e2e.yml`): runs the smoke test every Monday, on manual dispatch, and on pull requests to `main`, catching upstream `create-vite` drift early.
- Dependabot configuration for npm and GitHub Actions dependencies (weekly).
- `CONTRIBUTING.md` with development setup, commands, and commit style; the README now shows a CI status badge and a Contributing section.

### Changed
- Shared string generators and the `--skip-install` version recorder moved into `src/services/snippets.ts` and `src/services/dependencyRecorder.ts`; `FeatureService` delegates to them, so `devboiler create` output is unchanged.
- `README.md` documents the new command, feature table, and flags; `MANIFEST.md` and `IMPLEMENTATION.md` describe the feature registry and transaction model.

## [1.0.4] - 2026-12-03

### Added
- `--yes` / `-y` flag for fully non-interactive `create` runs: it uses npm (or the `-p` value if given), adds no features unless `--add-*` flags are passed, and exits with a clear error when no project name is provided.
- Headless defaults: when any `--add-*` flag is passed without `-p`, the package manager now defaults to npm instead of prompting.
- Interrupt safety: Ctrl+C (SIGINT) or SIGTERM during `create` now terminates every spawned child process, removes the partially created project directory (only when the run created it), prints a clear cancellation message, and exits with code 130.

### Changed
- Feature packages now land in the correct sections of the generated `package.json`: `tailwindcss`, `@tailwindcss/vite`, `prettier`, and `eslint-config-prettier` install into `devDependencies`, while `zustand` and `react-router-dom` stay in `dependencies`. All three package managers mark dev packages with `-D` (npm `install -D`, pnpm `add -D`, yarn `add -D`).
- `--skip-install` now skips every install, including feature packages. Instead, each feature package's latest version is resolved from the npm registry via `npm view <pkg> version` and written as `^<version>` into the generated `package.json` (`dependencies` or `devDependencies` as appropriate), and the printed next steps include the install command to run. If a version lookup fails (e.g. no network), the run exits with a clear error and rolls back the partially created project.
- `devboiler doctor` now treats git as optional (warning only) since `create` never needs it, and missing optional tools (pnpm, yarn, git) display their install URL instead of a generic "Not installed" label.
- The `[3/4] Adding features` progress line is skipped — and the step counter renumbered — when no features are selected.

### Fixed
- Removed a dead spinner instantiation from the `create` error handler.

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