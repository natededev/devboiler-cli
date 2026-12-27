# Contributing to DevBoiler

Thanks for your interest in improving DevBoiler!

## Getting started

- Node.js >= 22.18.0 (22, 24, and 26 are the supported lines; Node 18 and 20 are end-of-life)
- npm >= 9

```bash
git clone https://github.com/natededev/devboiler-cli.git
cd devboiler-cli
npm ci
```

## Project layout

- `src/` — TypeScript sources, compiled to `dist/` by `npm run build`
- `bin/devboiler.js` — thin launcher that imports `dist/index.js`
- `assets/` — the DevBoiler logo bundled into the npm package and stamped into generated projects
- `scripts/e2e.mjs` — end-to-end smoke test
- `scripts/demo-gif.py` — regenerates `assets/devboiler-add.gif` (the README recording) from real CLI output; needs Python 3 with Pillow and network access
- `.github/workflows/` — CI and weekly E2E workflows

## Development commands

| Command | What it does |
| --- | --- |
| `npm run build` | Type-checks and compiles `src/` to `dist/` |
| `npm run typecheck` | Type-checks `src/` including test files (`tsconfig.typecheck.json`, no emit) |
| `npm run dev` | Rebuilds on change |
| `npm run lint` | ESLint over `src/` |
| `npm run format` | Prettier over `src/**/*.ts` |
| `npm test` | Unit tests (Vitest, offline, no network) |
| `npm run test:watch` | Unit tests in watch mode |
| `npm run test:e2e` | End-to-end smoke test: build → `npm pack` → install the tarball into a temp dir → scaffold projects, add features (including the AI-ready scenario and AGENTS.md refresh), then `npm run build` + `npm run lint` in the generated apps. Needs network; not part of `npm test`. Scaffolds with a pinned `create-vite`; set `DEVBOILER_CREATE_VITE=latest` (or any version) to test another release. |

## Pull requests

1. Create a feature branch.
2. Make your change. Do not change CLI behavior unless the PR is explicitly about that.
3. Run `npm run build`, `npm run typecheck`, `npm run lint`, and `npm test` locally — all must pass.
4. If your change touches scaffolding output or the create flow, also run `npm run test:e2e`.
5. Update `CHANGELOG.md` under `[Unreleased]` (do not bump the version yourself).
6. Open a pull request against `main`. CI runs on Node 22.18.0, 22, 24, and 26 (ubuntu-latest) plus Node 24 (windows-latest and macos-latest); the E2E workflow runs on PRs to `main` and every Monday as two jobs — pinned and latest `create-vite`.

## Commit style

We follow [Conventional Commits](https://www.conventionalcommits.org/):

- `feat: ...` — new functionality
- `fix: ...` — bug fixes
- `chore: ...` — tooling, dependencies, CI
- `docs: ...` — documentation only
- `test: ...` — tests only
- `refactor: ...` — no behavior change

Examples: `chore: add vitest, e2e smoke test, and CI`, `feat: add --skip-install flag`.

Keep commits small and focused; one logical change per commit.

## Testing notes

- Unit tests live next to the code they cover as `src/**/*.test.ts` and must not hit the network — mock the npm-registry version lookups.
- Test files are excluded from the compiled build (`tsconfig.json` excludes `**/*.test.ts`) and from the npm package (the `files` allowlist does not include `src/`). Do not remove those guards.
- Fixtures are created under `os.tmpdir()` and must be cleaned up afterwards.
