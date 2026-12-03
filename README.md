<div align="center">

<img src="./assets/devboiler.svg" width="120" height="120" alt="devboiler logo" />

# DevBoiler

### The Hyper-Minimalist, Zero-Bloat Scaffolder for Modern Web Stacks

[![npm version](https://img.shields.io/npm/v/devboiler.svg?style=flat-square&color=zinc)](https://www.npmjs.com/package/devboiler)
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

Each `create` run is treated as a single workflow: if any step fails (a command exits with a non-zero code or a file operation is rejected), the partially generated project directory is deleted before the CLI exits, so you never inherit a half-configured workspace. Note: this rollback triggers on errors — killing the process yourself (e.g. Ctrl+C) interrupts it immediately and may leave the partial directory behind.

### Native Compilation Pipelines

Harnesses the native Vite compiler plugin for Tailwind CSS v4, completely bypassing legacy PostCSS abstractions for high-performance builds.

Following the design parameters found within the [Vite Core Repository](https://github.com/vitejs/vite), DevBoiler acts as a transparent orchestrator over the native build tool, ensuring your configuration remains clean, modular, and directly aligned with upstream specifications.

---

## 🚀 Quick Start

Launch the interactive setup wizard globally instantly without installation:

```bash
npx devboiler create
```

---

## ✅ Requirements

- Node.js `>= 18`
- A supported package manager: npm (bundled with Node.js), pnpm, or yarn
- Network access — scaffolding runs `create-vite@latest` and installs packages from the npm registry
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

---

## 🔍 System Diagnostics

Verify your local machine environment is fully compatible and optimized before running a scaffold:

```bash
npx devboiler doctor
```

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

---

## 📋 Supported Execution Flags

| Flag | Description |
|--------|-------------|
| `-p, --package-manager <npm \| pnpm \| yarn>` | Explicitly target runtime executor |
| `--add-tailwind` | Injects the native Tailwind CSS v4 Vite compilation engine |
| `--add-zustand` | Initializes typed global store configurations |
| `--add-react-router` | Maps client-side application routes |
| `--add-eslint-prettier` | Injects linting and formatting rule trees |
| `--skip-install` | Constructs directory architecture without running dependency installation |

---

## 💡 Philosophy

DevBoiler was designed around a simple principle:

> Generate only what developers actually need.

No hidden abstractions. No opinionated framework layers. No unnecessary dependencies. No vendor lock-in.

The generated project remains fully transparent, allowing developers to work directly with upstream tooling and official documentation while maintaining complete control over their codebase.

---

## 📄 License

MIT License.

See the [LICENSE](LICENSE) file for details.