import fs from 'fs-extra';
import path from 'path';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { logger } from '../utils/index.js';
import { PackageManagerService } from './PackageManagerService.js';
import {
  addImportToSource,
  getCounterStore as counterStoreSnippet,
  getEslintFlatConfig as eslintFlatConfigSnippet,
  getPrettierConfig as prettierConfigSnippet,
  getPrettierMergedEslintConfig as prettierMergedEslintConfigSnippet,
  getTailwindCss as tailwindCssSnippet,
} from './snippets.js';
import {
  addFormatScript as addFormatScriptToPackageJson,
  recordPackageVersions as recordPackageVersionsInProject,
  resolveLatestVersion as resolvePackageLatestVersion,
} from './dependencyRecorder.js';
import type { PackageManager, FeatureFlags } from '../types/index.js';

/**
 * Feature configuration for progressive enhancement.
 * `packages` are runtime dependencies (installed into `dependencies`),
 * `devPackages` are development dependencies (`devDependencies`).
 */
interface FeatureConfig {
  name: string;
  packages: string[];
  devPackages: string[];
  files: Record<string, string>;
}

/**
 * Absolute path to the DevBoiler SVG logo bundled with the CLI package at
 * assets/devboiler.svg. Resolved at runtime from the compiled output location
 * (dist/services/), so it resolves correctly both inside the repository and
 * from an installed copy of the npm package.
 * The SVG is copied into each scaffolded project as a static favicon asset.
 */
const SVG_PATH = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'assets',
  'devboiler.svg'
);

/**
 * Last `typescript-eslint` minor whose `@typescript-eslint/visitor-keys`
 * still depends on `eslint-visitor-keys@^4`. Version 8.56+ pulls
 * `eslint-visitor-keys@5`, which declares `^20.19.0 || ^22.13.0 || >=24`;
 * Yarn 1 hard-fails the install on our Node 22.12.0 floor.
 *
 * Pinning this in generated projects keeps npm, pnpm, and yarn installs clean
 * on every supported Node version without raising the floor.
 */
export const PINNED_TYPESCRIPT_ESLINT_VERSION = '8.55.0';

/**
 * Service for adding features to a scaffolded Vite project
 * Handles Tailwind CSS, Zustand, React Router, and ESLint/Prettier
 * Also provides base template cleanup for a zero-bloat starting point
 */
export class FeatureService {
  private readonly projectPath: string;
  private readonly packageManager: PackageManager;
  private readonly packageManagerService: PackageManagerService;
  private readonly projectName: string;
  private readonly skipInstall: boolean;

  constructor(
    projectPath: string,
    packageManager: PackageManager = 'npm',
    projectName?: string,
    skipInstall: boolean = false
  ) {
    this.projectPath = projectPath;
    this.packageManager = packageManager;
    this.packageManagerService = new PackageManagerService(packageManager);
    this.projectName = projectName || path.basename(projectPath);
    this.skipInstall = skipInstall;
  }

  /**
   * Clean up the base Vite template to provide a zero-bloat starting point
   * Removes default styling, strips App.tsx to a minimal component,
   * replaces the Vite favicon with DevBoiler's logo, and updates the title.
   */
  async cleanupBaseTemplate(): Promise<void> {
    logger.info('Cleaning up base template...');

    // Delete src/App.css (default Vite styling)
    const appCssPath = path.join(this.projectPath, 'src', 'App.css');
    if (await fs.pathExists(appCssPath)) {
      await fs.remove(appCssPath);
    }

    // Clear src/index.css (remove default Vite styles)
    const indexCssPath = path.join(this.projectPath, 'src', 'index.css');
    await fs.writeFile(indexCssPath, '');

    // Delete leftover template assets from the scaffolded project. The
    // defaults shift between create-vite releases (older templates ship
    // public/vite.svg as the favicon; current ones ship public/icons.svg
    // and a src/assets folder of demo images), so each entry is removed
    // only when it actually exists.
    const leftoverTemplateAssets = [
      path.join('public', 'vite.svg'), // legacy default favicon
      path.join('public', 'icons.svg'), // default demo icon sprite
      path.join('src', 'assets'), // default demo images (react.svg, hero.png)
    ];
    for (const leftoverAsset of leftoverTemplateAssets) {
      const leftoverAssetPath = path.join(this.projectPath, leftoverAsset);
      if (await fs.pathExists(leftoverAssetPath)) {
        await fs.remove(leftoverAssetPath);
      }
    }

    // Strip src/App.tsx to a clean, minimal component
    const appTsxPath = path.join(this.projectPath, 'src', 'App.tsx');
    await fs.writeFile(appTsxPath, this.getMinimalApp());

    // Replace favicon and title in index.html
    const indexPath = path.join(this.projectPath, 'index.html');
    if (await fs.pathExists(indexPath)) {
      let html = await fs.readFile(indexPath, 'utf-8');

      // Remove default Vite favicon link (href="/vite.svg" or href="/favicon.svg")
      html = html.replace(
        /<link[^>]*rel="icon"[^>]*\/?\s*>/i,
        ''
      );

      // Copy the DevBoiler SVG logo from the CLI package into the project's public/ directory
      const publicDir = path.join(this.projectPath, 'public');
      await fs.ensureDir(publicDir);
      const svgContents = await fs.readFile(SVG_PATH, 'utf-8');
      await fs.writeFile(path.join(publicDir, 'favicon.svg'), svgContents, 'utf-8');

      // Reference the favicon via a clean relative path
      html = html.replace(
        '</head>',
        `  <link rel="icon" type="image/svg+xml" href="/favicon.svg" />\n  </head>`
      );

      // Replace <title> content: "Vite + React" or any existing title
      html = html.replace(
        /<title>[^<]*<\/title>/,
        `<title>DevBoiler | ${this.projectName}</title>`
      );

      await fs.writeFile(indexPath, html);
    }

    logger.success('Base template cleaned up');
  }

  /**
   * Configure absolute path aliases (@ prefix pointing to src/)
   * Updates tsconfig.app.json (falling back to the root tsconfig.json for
   * older templates) and adds resolve.alias to vite.config.ts
   */
  async configurePathAliases(): Promise<void> {
    logger.info('Configuring path aliases...');
    await this.writeTsconfigAliases();

    // Update vite.config.ts
    // Note: vite.config.ts runs in ESM mode where __dirname is not available.
    // fileURLToPath(new URL(...)) is the upstream-recommended way to point an
    // alias at an absolute file system path.
    const viteConfigPath = path.join(this.projectPath, 'vite.config.ts');
    if (await fs.pathExists(viteConfigPath)) {
      const viteConfig = await fs.readFile(viteConfigPath, 'utf-8');

      // If resolve.alias is already configured, skip
      if (viteConfig.includes('resolve:')) {
        logger.success('Path aliases already configured in vite.config.ts');
        return;
      }

      // Replace the defineConfig content to add resolve.alias
      const updatedConfig = this.addImportToTsx(
        viteConfig.replace(
          /plugins: \[react\(\)\]/,
          `resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
    },
    plugins: [react()]`
        ),
        "import { fileURLToPath } from 'node:url';\n"
      );

      await fs.writeFile(viteConfigPath, updatedConfig);
    }

    logger.success('Path aliases configured');
  }

  /**
   * Write the '@/*' TypeScript path mapping into the tsconfig file that
   * actually owns the compiler options for src/. Current create-vite
   * templates split the root tsconfig.json into references plus
   * tsconfig.app.json, so writing compilerOptions into the root file is a
   * no-op for type-checking; older templates keep a single tsconfig.json.
   */
  private async writeTsconfigAliases(): Promise<void> {
    const appTsconfigPath = path.join(this.projectPath, 'tsconfig.app.json');
    const rootTsconfigPath = path.join(this.projectPath, 'tsconfig.json');

    let tsconfigPath: string | undefined;
    if (await fs.pathExists(appTsconfigPath)) {
      tsconfigPath = appTsconfigPath;
    } else if (await fs.pathExists(rootTsconfigPath)) {
      tsconfigPath = rootTsconfigPath;
    }

    if (!tsconfigPath) {
      logger.warning('No tsconfig found — skipping TypeScript path aliases');
      return;
    }

    // tsconfig files can contain comments, so patch the raw text instead of
    // round-tripping through JSON.parse
    const tsconfig = await fs.readFile(tsconfigPath, 'utf-8');

    if (tsconfig.includes('"paths"')) {
      return;
    }

    const patched = tsconfig.replace(
      /"compilerOptions":\s*\{/,
      `"compilerOptions": {
    "paths": { "@/*": ["./src/*"] },`
    );

    if (patched === tsconfig) {
      logger.warning(
        `No compilerOptions found in ${path.basename(
          tsconfigPath
        )} — skipping TypeScript path aliases`
      );
      return;
    }

    await fs.writeFile(tsconfigPath, patched);
  }

  /**
   * Ensure the generated project type-checks with TypeScript strict mode.
   *
   * The pinned create-vite template already enables it, but the template has
   * changed this before, so the create flow enforces it textually (comments and
   * formatting survive; no JSON round-trip). Only `create` calls this — `add`
   * never rewrites an existing project's tsconfig.
   */
  async enableStrictMode(): Promise<void> {
    const candidates = ['tsconfig.app.json', 'tsconfig.json'];
    let tsconfigPath: string | undefined;
    for (const candidate of candidates) {
      const absolutePath = path.join(this.projectPath, candidate);
      if (await fs.pathExists(absolutePath)) {
        tsconfigPath = absolutePath;
        break;
      }
    }

    if (!tsconfigPath) {
      logger.warning('No tsconfig found — skipping TypeScript strict mode');
      return;
    }

    const tsconfig = await fs.readFile(tsconfigPath, 'utf-8');
    if (/"strict"\s*:\s*true/.test(tsconfig)) {
      return;
    }

    let patched = tsconfig;
    if (/"strict"\s*:\s*false/.test(tsconfig)) {
      patched = tsconfig.replace(/"strict"\s*:\s*false/, '"strict": true');
    } else {
      const compilerOptions = /"compilerOptions"\s*:\s*\{/.exec(tsconfig);
      if (!compilerOptions) {
        logger.warning(
          `No compilerOptions found in ${path.basename(
            tsconfigPath
          )} — skipping TypeScript strict mode`
        );
        return;
      }
      const insertAt = compilerOptions.index + compilerOptions[0].length;
      patched = `${tsconfig.slice(0, insertAt)}\n    "strict": true,${tsconfig.slice(
        insertAt
      )}`;
    }

    if (patched === tsconfig) {
      return;
    }

    await fs.writeFile(tsconfigPath, patched);
    logger.info('Enabled TypeScript strict mode');
  }

  /**
   * Keep the template's tooling installable on the supported Node floor.
   *
   * create-vite's react-ts template lists `typescript-eslint` with a caret
   * range, so a fresh scaffold resolves 8.56+ and its visitor-keys dependency
   * pulls `eslint-visitor-keys@5` (Node ^20.19 || ^22.13 || >=24). Yarn 1
   * treats that as a hard install failure on Node 22.12. Pin the last
   * compatible 8.x minor for ESLint 9 templates; leave other majors alone.
   */
  async pinNodeCompatibleTooling(): Promise<void> {
    const packageJsonPath = path.join(this.projectPath, 'package.json');
    if (!(await fs.pathExists(packageJsonPath))) {
      return;
    }

    const packageJson = (await fs.readJson(packageJsonPath)) as {
      devDependencies?: Record<string, string>;
    };
    const devDependencies = packageJson.devDependencies;
    const current = devDependencies?.['typescript-eslint'];
    const eslint = devDependencies?.eslint;
    if (!devDependencies || typeof current !== 'string') {
      return;
    }
    // 8.55 peers ESLint 8/9 only. ESLint 10 templates (create-vite 9) keep
    // their own typescript-eslint 8.x, which supports ESLint 10.
    if (typeof eslint !== 'string' || !/^[\^~]?9\./.test(eslint)) {
      return;
    }
    if (!/^[\^~]?8\./.test(current)) {
      return;
    }
    if (current === PINNED_TYPESCRIPT_ESLINT_VERSION) {
      return;
    }

    devDependencies['typescript-eslint'] = PINNED_TYPESCRIPT_ESLINT_VERSION;
    await fs.writeJson(packageJsonPath, packageJson, { spaces: 2 });
    logger.info(
      `Pinned typescript-eslint to ${PINNED_TYPESCRIPT_ESLINT_VERSION} for Node 22.12 compatibility`
    );
  }

  /**
   * Feature configurations with package dependencies and file contents
   */
  private getFeatureConfigs(): Record<string, FeatureConfig> {
    return {
      tailwind: {
        name: 'Tailwind CSS',
        // Tailwind is build-time tooling — it ships as devDependencies
        packages: [],
        devPackages: ['tailwindcss', '@tailwindcss/vite'],
        files: {
          'src/index.css': this.getTailwindCss(),
        },
      },
      zustand: {
        name: 'Zustand',
        packages: ['zustand'],
        devPackages: [],
        files: {
          'src/store/counterStore.ts': this.getCounterStore(),
        },
      },
      'react-router': {
        name: 'React Router',
        packages: ['react-router-dom'],
        devPackages: [],
        files: {},
      },
      'eslint-prettier': {
        name: 'ESLint & Prettier',
        packages: [],
        devPackages: ['prettier', 'eslint-config-prettier'],
        files: {},
      },
    };
  }

  /**
   * Add Tailwind CSS v4 to the project using the native Vite plugin
   */
  async addTailwind(): Promise<void> {
    const configs = this.getFeatureConfigs();
    const config = configs.tailwind;
    if (!config) {
      throw new Error('Tailwind config not found');
    }
    
    logger.info('Adding Tailwind CSS v4...');

    // Install build tooling into devDependencies (or record versions when
    // --skip-install is active)
    await this.installOrRecord(config.devPackages, true);

    // Programmatically inject @tailwindcss/vite into vite.config.ts
    await this.injectTailwindVitePlugin();

    // Update src/index.css with Tailwind v4 import directive
    const cssPath = path.join(this.projectPath, 'src', 'index.css');
    await fs.writeFile(cssPath, config.files['src/index.css'] ?? '');

    logger.success('Tailwind CSS v4 added successfully');
  }

  /**
   * Inject the @tailwindcss/vite plugin into the scaffolded vite.config.ts.
   * Adds the import statement and appends tailwindcss() to the plugins array.
   */
  private async injectTailwindVitePlugin(): Promise<void> {
    const viteConfigPath = path.join(this.projectPath, 'vite.config.ts');
    if (!(await fs.pathExists(viteConfigPath))) {
      throw new Error('vite.config.ts not found — cannot inject Tailwind v4 plugin');
    }

    let config = await fs.readFile(viteConfigPath, 'utf-8');

    // Skip if already configured
    if (config.includes('@tailwindcss/vite')) {
      return;
    }

    // Add the import statement after the last existing import
    config = this.addImportToTsx(
      config,
      `import tailwindcss from '@tailwindcss/vite';\n`
    );

    // Inject tailwindcss() into the plugins array
    config = config.replace(
      /plugins:\s*\[(.*?)\]/s,
      (_match: string, inner: string) => {
        const plugins = inner
          .split(',')
          .map((s: string) => s.trim())
          .filter((s: string) => s.length > 0);
        plugins.unshift('tailwindcss()');
        return `plugins: [${plugins.join(', ')}]`;
      }
    );

    await fs.writeFile(viteConfigPath, config);
  }

  /**
   * Insert an import statement after the last existing import in a TypeScript
   * source string. Falls back to prepending when no imports exist.
   * (Implementation shared with the `add` command.)
   */
  private addImportToTsx(config: string, importStatement: string): string {
    return addImportToSource(config, importStatement);
  }

  /**
   * Add Zustand to the project
   */
  async addZustand(): Promise<void> {
    const configs = this.getFeatureConfigs();
    const config = configs.zustand;
    if (!config) {
      throw new Error('Zustand config not found');
    }
    
    logger.info('Adding Zustand...');

    // Install runtime dependencies
    await this.installOrRecord(config.packages, false);

    // Create store directory and file
    const storeDir = path.join(this.projectPath, 'src', 'store');
    await fs.ensureDir(storeDir);
    await this.writeFile(path.join('src', 'store', 'counterStore.ts'), config.files['src/store/counterStore.ts'] ?? '');

    logger.success('Zustand added successfully');
  }

  /**
   * Add React Router to the project
   * Writes a dashboard-style App.tsx showing active features
   */
  async addReactRouter(features: FeatureFlags): Promise<void> {
    const configs = this.getFeatureConfigs();
    const config = configs['react-router'];
    if (!config) {
      throw new Error('React Router config not found');
    }

    logger.info('Adding React Router...');

    // Install runtime dependencies
    await this.installOrRecord(config.packages, false);

    // Replace App.tsx with dashboard layout
    const appPath = path.join(this.projectPath, 'src', 'App.tsx');
    await fs.writeFile(appPath, this.getReactRouterApp(features));

    logger.success('React Router added successfully');
  }

  /**
   * Add React Router with Zustand integration
   * Creates a composable multi-page dashboard with a global counter
   * demonstrating state persistence across routes
   */
  async addReactRouterWithZustand(features: FeatureFlags): Promise<void> {
    const configs = this.getFeatureConfigs();
    const config = configs['react-router'];
    if (!config) {
      throw new Error('React Router config not found');
    }

    logger.info('Adding React Router with Zustand integration...');

    // Install runtime dependencies (Zustand should already be installed)
    await this.installOrRecord(config.packages, false);

    // Replace App.tsx with composable dashboard layout
    const appPath = path.join(this.projectPath, 'src', 'App.tsx');
    await fs.writeFile(appPath, this.getComposableAppLayout(features));

    logger.success('React Router with Zustand integration added successfully');
  }

  /**
   * Add ESLint and Prettier to the project.
   * The scaffolded template already ships an ESLint flat config
   * (eslint.config.js) thanks to the --eslint flag passed to create-vite, so
   * DevBoiler only layers Prettier on top: it installs
   * prettier + eslint-config-prettier, preserves the upstream lint rules, and
   * appends eslint-config-prettier so ESLint focuses on code quality while
   * Prettier owns formatting.
   */
  async addEslintPrettier(): Promise<void> {
    const configs = this.getFeatureConfigs();
    const config = configs['eslint-prettier'];
    if (!config) {
      throw new Error('ESLint & Prettier config not found');
    }

    logger.info('Adding ESLint & Prettier...');

    // Install dev packages (or record versions with --skip-install)
    await this.installOrRecord(config.devPackages, true);

    const eslintConfigPath = path.join(this.projectPath, 'eslint.config.js');

    if (await fs.pathExists(eslintConfigPath)) {
      // Keep the template's upstream ESLint rules untouched: move the
      // original config aside and re-export it with eslint-config-prettier
      // appended.
      await fs.move(
        eslintConfigPath,
        path.join(this.projectPath, 'eslint.config.base.js')
      );
      await this.writeFile(
        'eslint.config.js',
        this.getPrettierMergedEslintConfig()
      );
    } else {
      // Defensive fallback: the template shipped without an ESLint flat
      // config, so generate the standard config used by create-vite's ESLint
      // variant and install the stack it references.
      await this.installOrRecord(
        [
          'eslint',
          '@eslint/js',
          'globals',
          'typescript-eslint',
          'eslint-plugin-react-hooks',
          'eslint-plugin-react-refresh',
        ],
        true
      );
      await this.writeFile('eslint.config.js', this.getEslintFlatConfig());
    }

    await this.writeFile('.prettierrc', this.getPrettierConfig());

    // Expose a `format` script so the "npm run format" hint printed by the
    // create command maps to a real script in the generated project
    await this.addFormatScript();

    logger.success('ESLint & Prettier added successfully');
  }

  /**
   * Write a file to the project directory
   */
  private async writeFile(filePath: string, content: string): Promise<void> {
    const fullPath = path.join(this.projectPath, filePath);
    await fs.ensureDir(path.dirname(fullPath));
    await fs.writeFile(fullPath, content);
  }

  /**
   * Install the given packages with the chosen package manager, or — when
   * --skip-install is active — resolve each package's latest version from
   * the npm registry and record it as `^<version>` in the project's
   * package.json, under `dependencies` (dev=false) or `devDependencies`
   * (dev=true) depending on the package's role.
   */
  private async installOrRecord(
    packages: string[],
    dev: boolean
  ): Promise<void> {
    if (packages.length === 0) {
      return;
    }

    if (!this.skipInstall) {
      await this.packageManagerService.addPackages(
        packages,
        this.projectPath,
        dev
      );
      return;
    }

    // Recording is shared with `devboiler add --skip-install`; the resolver
    // stays routed through this instance so tests can stub the registry call.
    await recordPackageVersionsInProject(
      this.projectPath,
      packages,
      dev,
      (pkg) => this.resolveLatestVersion(pkg)
    );
  }

  /**
   * Resolve the latest published version of a package via
   * `npm view <pkg> version`. Needed when --skip-install prevents a real
   * install but package.json still has to list accurate versions.
   */
  private async resolveLatestVersion(pkg: string): Promise<string> {
    return resolvePackageLatestVersion(pkg);
  }

  /**
   * Add a `format` script to the generated project's package.json so the
   * "npm run format" advice printed at the end of `devboiler create` is
   * backed by an actual script. No-op when the script already exists.
   */
  private async addFormatScript(): Promise<void> {
    await addFormatScriptToPackageJson(this.projectPath);
  }

  // ==================== Snippet Generators ====================

  /**
   * Return conditional Tailwind CSS class names or fallback inline styles.
   * When Tailwind is enabled, elements use className with utility classes.
   * When Tailwind is disabled, a clean classless fallback is used.
   */
  private getCss(features: FeatureFlags): Record<string, string> {
    const tw = features.addTailwind;

    return {
      // App shell — dark modern canvas
      appShell: tw
        ? 'bg-zinc-950 text-zinc-50 min-h-screen font-sans antialiased'
        : '',

      // Navigation bar
      nav: tw
        ? 'border-b border-zinc-800 px-6 py-4 flex items-center gap-6'
        : '',
      
      // Navigation links
      navLink: tw
        ? 'text-zinc-400 hover:text-zinc-100 transition-colors no-underline text-sm font-medium'
        : '',

      // Dashboard content wrapper
      dashboard: tw
        ? 'max-w-3xl mx-auto px-6 py-16'
        : '',

      // Architecture page wrapper
      architecture: tw
        ? 'max-w-3xl mx-auto px-6 py-16'
        : '',

      // H1 heading
      h1: tw
        ? 'text-4xl font-bold tracking-tight mb-2'
        : '',

      // Subtitle / lead paragraph
      lead: tw
        ? 'text-zinc-400 text-lg leading-relaxed'
        : '',

      // Section heading (h2)
      h2: tw
        ? 'text-lg font-semibold text-zinc-200 mt-10 mb-4'
        : '',

      // Feature badges list container
      badgeList: tw
        ? 'list-none p-0 flex flex-wrap gap-2'
        : '',

      // Individual feature badge pill
      badgeItem: tw
        ? 'bg-zinc-900 border border-zinc-800 text-zinc-400 px-3 py-1 rounded-full text-xs font-medium'
        : '',

      // Section paragraph body
      body: tw
        ? 'text-zinc-400 leading-relaxed'
        : '',

      // Tip / footnote text
      tip: tw
        ? 'text-sm text-zinc-500 mt-6'
        : '',

      // Counter value display
      counterValue: tw
        ? 'text-2xl font-bold text-zinc-50 my-2'
        : '',

      // Button group container
      buttonGroup: tw
        ? 'flex items-center gap-3 mt-4'
        : '',

      // Action button
      button: tw
        ? 'bg-zinc-800 hover:bg-zinc-700 active:bg-zinc-600 text-zinc-200 px-4 py-2 rounded-lg text-sm font-medium border border-zinc-700 transition-colors cursor-pointer'
        : '',

      // Footer
      footer: tw
        ? 'border-t border-zinc-800 px-6 py-6 flex items-center justify-center gap-2 text-xs text-zinc-600'
        : '',

      // Footer logo
      footerLogo: tw
        ? 'w-5 h-5'
        : '',
    };
  }

  /**
   * Build a bullet list of active feature badges
   */
  private getFeatureBadges(features: FeatureFlags): string {
    const css = this.getCss(features);
    const badges: string[] = [];

    const wrap = (text: string): string => {
      if (features.addTailwind) {
        return `      <li className="${css.badgeItem}">${text}</li>`;
      }
      return `      <li>${text}</li>`;
    };

    badges.push(wrap('React Router — Client-side routing active'));
    badges.push(wrap('Path Aliases — @/ import shortcuts configured'));

    if (features.addTailwind) {
      badges.push(wrap('Tailwind CSS v4 — Utility-first CSS ready'));
    }
    if (features.addZustand) {
      badges.push(wrap('Zustand — Global state management active'));
    }
    if (features.addEslintPrettier) {
      badges.push(wrap('ESLint & Prettier — Code quality tooling active'));
    }

    return badges.join('\n');
  }

  /**
   * Generate a footer with the DevBoiler logo and brand text, rendered
   * at the bottom of every page (like Next.js). Uses a small SVG + "DevBoiler" label.
   */
  private getFooter(tw: boolean): string {
    const footerClass = tw ? ` className="${this.getCss({ addTailwind: tw, addZustand: false, addReactRouter: false, addEslintPrettier: false }).footer}"` : '';
    const logoClass = tw
      ? `className="${this.getCss({ addTailwind: tw, addZustand: false, addReactRouter: false, addEslintPrettier: false }).footerLogo}"`
      : 'style={{ width: \'20px\', height: \'20px\' }}';

    const footerStyle = tw ? '' : ' style={{ padding: \'1.5rem\', borderTop: \'1px solid #eee\', textAlign: \'center\', fontSize: \'0.75rem\', color: \'#999\', display: \'flex\', alignItems: \'center\', justifyContent: \'center\', gap: \'0.5rem\' }}';

    return `      <footer${footerClass}${footerStyle}>
        <svg ${logoClass} viewBox="0 0 425.85 338.09" xmlns="http://www.w3.org/2000/svg">
          <polygon fill="#A9A6A1" points="425.59,304.01 425.59,337.85 272.41,320.21 398.27,304.01" />
          <polygon fill="#AEADA8" points="425.59,89.6 425.59,280.01 407.67,184.88" />
          <polygon fill="#F5F6F0" points="425.59,89.6 407.67,184.88 389.74,95.97" />
          <polygon fill="#7D7C78" points="407.67,184.88 425.59,280.01 389.74,272.78" />
          <polygon fill="#E7E6E1" points="425.59,89.6 389.74,95.97 396.53,63.44" />
          <polygon fill="#494A45" points="425.59,280.01 398.27,304.01 389.74,272.78" />
          <polygon fill="#32342F" points="425.59,337.85 120.39,337.85 272.41,320.21" />
          <polygon fill="#475E4A" points="389.74,95.97 407.67,184.88 389.74,272.78" />
          <polygon fill="#706F6A" points="389.74,272.78 398.27,304.01 273.79,288.54" />
          <polygon fill="#A8AAA5" points="398.27,304.01 272.41,320.21 146.56,304.01" />
          <polygon fill="#FAFDF6" points="396.53,63.44 389.74,95.97 272.63,79.34" />
          <polygon fill="#DDDED8" points="396.53,63.44 272.63,79.34 272.61,79.34 148.58,63.44" />
          <polygon fill="#7E7F79" points="396.53,63.44 148.58,63.44 272.63,34.23" />
          <polygon fill="#EEF1EA" points="396.53,63.44 272.63,34.23 285.93,34.23 296.49,34.23 353.31,34.23" />
          <polygon fill="#B3B2AE" points="389.74,95.97 389.74,272.78 272.92,183.15" />
          <polygon fill="#D2D3CD" points="389.74,95.97 272.92,183.15 272.56,95.97" />
          <polygon fill="#34623D" points="389.74,95.97 272.56,95.97 157.26,95.97 272.61,79.34 272.63,79.34" />
          <polygon fill="#D3DECD" points="389.74,272.78 273.79,288.54 156.1,272.78" />
          <polygon fill="#617460" points="389.74,272.78 156.1,272.78 272.92,183.15" />
          <polygon fill="#9C9D97" points="305.74,10.23 296.49,34.23 285.93,34.23 293.02,10.23" />
          <polygon fill="#E6E5E0" points="305.74,10.23 293.02,10.23 284.2,0.25 295.62,0.25" />
          <polygon fill="#CACBC5" points="284.2,0.25 293.02,10.23 252.25,10.23 278.27,0.25" />
          <polygon fill="#5B5C57" points="293.02,10.23 285.93,34.23 272.63,34.23 258.17,34.23 252.25,10.23" />
          <polygon fill="#B0AFAB" points="278.27,0.25 252.25,10.23 252.25,0.25" />
          <polygon fill="#3B3D38" points="273.79,288.54 146.56,304.01 156.1,272.78" />
          <path fill="#1F2A24" d="M272.56,95.97l0.36,87.18l-116.24,0.57l0.58-87.75H272.56z M257.45,164.35v-8.24h-38.02v8.24H257.45z M211.62,141.36v-8.53l-34.12-17.92v9.97l22.99,12.44l-22.99,13.44v10.7L211.62,141.36z" />
          <polygon fill="#717B70" points="272.92,183.15 156.1,272.78 156.68,183.72" />
          <polygon fill="#959691" points="272.63,34.23 148.58,63.44 193.84,34.23 250.51,34.23 258.17,34.23" />
          <polygon fill="#B1B0AB" points="272.61,79.34 157.26,95.97 148.58,63.44" />
          <polygon fill="#636260" points="272.41,320.21 120.39,337.85 119.81,304.01 146.56,304.01" />
          <polygon fill="#777A73" points="252.25,10.23 258.17,34.23 250.51,34.23 240.53,10.23" />
          <rect x="219.43" y="156.11" fill="#8FFC89" width="38.02" height="8.24" />
          <polygon fill="#656A66" points="252.25,0.25 252.25,10.23 240.53,10.23" />
          <polygon fill="#8FFC89" points="211.62,132.83 211.62,141.36 177.5,161.46 177.5,150.76 200.49,137.32 177.5,124.88 177.5,114.91" />
          <polygon fill="#757573" points="148.58,63.44 157.26,95.97 120.39,90.62" />
          <polygon fill="#ABD6A9" points="157.26,95.97 156.68,183.72 156.1,272.78 137.45,182.71" />
          <polygon fill="#696B66" points="157.26,95.97 137.45,182.71 120.39,90.62" />
          <polygon fill="#3A3A3A" points="137.45,182.71 156.1,272.78 120.39,278.28" />
          <polygon fill="#5C5C5A" points="156.1,272.78 146.56,304.01 120.39,278.28" />
          <polygon fill="#ACADA7" points="120.39,90.62 137.45,182.71 120.39,278.28 120.39,263.53 120.39,197.03 120.39,150.76 120.39,144.69" />
          <polygon fill="#4B4B49" points="120.39,197.03 120.39,263.53 90.17,182.57" />
          <polygon fill="#787876" points="120.39,150.76 120.39,197.03 90.17,182.57" />
          <polygon fill="#C1C2BC" points="120.39,144.69 120.39,150.76 90.17,182.57 44.78,82.38 56.78,82.38 110.7,144.69" />
          <polygon fill="#404040" points="90.17,182.57 120.39,263.53 62.85,219.15" />
          <polygon fill="#7A8080" points="44.78,82.38 90.17,182.57 35.52,124.45" />
          <polygon fill="#66676B" points="35.52,124.45 90.17,182.57 62.85,219.15" />
          <polygon fill="#60635C" points="44.78,82.38 35.52,124.45 0.25,82.38" />
        </svg>
        DevBoiler
      </footer>`;
  }

  private getMinimalApp(): string {
    return `function App() {
  return (
    <main>
      <h1>React + Vite + TypeScript</h1>
      <p>Start building from this bloat-free setup.</p>
    </main>
  );
}

export default App;
`;
  }

  private getTailwindCss(): string {
    return tailwindCssSnippet();
  }

  private getCounterStore(): string {
    return counterStoreSnippet();
  }

  /**
   * Generate a standalone React Router dashboard layout
   * Renders a DevBoiler Status Dashboard with feature badges and SVG logo.
   * Uses Tailwind v4 classes when enabled, clean HTML fallback otherwise.
   */
  private getReactRouterApp(features: FeatureFlags): string {
    const css = this.getCss(features);
    const badges = this.getFeatureBadges(features);
    const tw = features.addTailwind;
    const footer = this.getFooter(tw);

    // Navigation links — shared between both views
    const navLinks = tw
      ? `<Link to="/" className="${css.navLink}">Dashboard</Link>
        <Link to="/architecture" className="${css.navLink}">System Architecture</Link>`
      : `<Link to="/" style={{ marginRight: '1rem' }}>Dashboard</Link>
        <Link to="/architecture">System Architecture</Link>`;

    const appShellClass = tw ? ` className="${css.appShell}"` : '';
    const navClass = tw ? ` className="${css.nav}"` : '';
    const navStyle = tw ? '' : ' style={{ padding: \'1rem\', borderBottom: \'1px solid #eee\', marginBottom: \'2rem\' }}';

    const dashboardClass = tw ? ` className="${css.dashboard}"` : '';
    const h1Class = tw ? ` className="${css.h1}"` : '';
    const leadClass = tw ? ` className="${css.lead}"` : '';
    const h2Class = tw ? ` className="${css.h2}"` : '';
    const badgeListClass = tw ? ` className="${css.badgeList}"` : '';
    const tipClass = tw ? ` className="${css.tip}"` : '';
    const bodyClass = tw ? ` className="${css.body}"` : '';
    const archClass = tw ? ` className="${css.architecture}"` : '';

    const zustandTip = features.addZustand
      ? `        <p${tipClass}>
          Tip: Navigate to System Architecture to see the global counter in action.
        </p>`
      : '';

    return `import { BrowserRouter as Router, Routes, Route, Link } from 'react-router-dom';

// Dashboard — project status overview
function Dashboard() {
  return (
    <div${dashboardClass}>
      <h1${h1Class}>DevBoiler Status Dashboard</h1>
      <p${leadClass}>Your scaffolded project is ready. Below are the active tooling layers.</p>

      <h2${h2Class}>Active Features</h2>
      <ul${badgeListClass}>
${badges}
      </ul>

${zustandTip}
    </div>
  );
}

// System Architecture — explains the routing layer
function Architecture() {
  return (
    <div${archClass}>
      <h1${h1Class}>System Architecture</h1>
      <p${bodyClass}>
        React Router provides client-side routing between these views.
        The URL bar updates without a full page reload, enabling fast
        navigation across the application.
      </p>
    </div>
  );
}

// Main App component with two-route navigation
function App() {
  return (
    <div${appShellClass}>
      <Router>
        <nav${navClass}${navStyle}>
          ${navLinks}
        </nav>
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/architecture" element={<Architecture />} />
        </Routes>
        ${footer}
      </Router>
    </div>
  );
}

export default App;
`;
  }

  /**
   * Generate a composable multi-page dashboard with Zustand integration
   * Demonstrates reading and writing to a Zustand store across routes.
   * Uses Tailwind v4 classes when enabled, clean HTML fallback otherwise.
   */
  private getComposableAppLayout(features: FeatureFlags): string {
    const css = this.getCss(features);
    const badges = this.getFeatureBadges(features);
    const tw = features.addTailwind;
    const footer = this.getFooter(tw);

    // Navigation links
    const navLinks = tw
      ? `<Link to="/" className="${css.navLink}">Dashboard</Link>
        <Link to="/architecture" className="${css.navLink}">System Architecture</Link>`
      : `<Link to="/" style={{ marginRight: '1rem' }}>Dashboard</Link>
        <Link to="/architecture">System Architecture</Link>`;

    const appShellClass = tw ? ` className="${css.appShell}"` : '';
    const navClass = tw ? ` className="${css.nav}"` : '';
    const navStyle = tw ? '' : ' style={{ padding: \'1rem\', borderBottom: \'1px solid #eee\', marginBottom: \'2rem\' }}';

    const dashboardClass = tw ? ` className="${css.dashboard}"` : '';
    const h1Class = tw ? ` className="${css.h1}"` : '';
    const leadClass = tw ? ` className="${css.lead}"` : '';
    const h2Class = tw ? ` className="${css.h2}"` : '';
    const badgeListClass = tw ? ` className="${css.badgeList}"` : '';
    const counterValueClass = tw ? ` className="${css.counterValue}"` : '';
    const buttonGroupClass = tw ? ` className="${css.buttonGroup}"` : '';
    const bodyClass = tw ? ` className="${css.body}"` : '';
    const archClass = tw ? ` className="${css.architecture}"` : '';
    const tipClass = tw ? ` className="${css.tip}"` : '';

    // Buttons with conditional Tailwind or inline styles
    let buttonInc: string;
    let buttonDec: string;
    let buttonReset: string;
    if (tw) {
      buttonInc = `<button onClick={increment} className="${css.button}">+ Increment</button>`;
      buttonDec = `<button onClick={decrement} className="${css.button}">- Decrement</button>`;
      buttonReset = `<button onClick={reset} className="${css.button}">Reset</button>`;
    } else {
      buttonInc = `<button onClick={increment} style={{ marginRight: '0.5rem' }}>+ Increment</button>`;
      buttonDec = `<button onClick={decrement} style={{ marginRight: '0.5rem' }}>- Decrement</button>`;
      buttonReset = `<button onClick={reset}>Reset</button>`;
    }

    return `import { BrowserRouter as Router, Routes, Route, Link } from 'react-router-dom';
import { useCounterStore } from '@/store/counterStore';

// Dashboard — project status overview with global counter
function Dashboard() {
  const { count, increment, decrement, reset } = useCounterStore();

  return (
    <div${dashboardClass}>
      <h1${h1Class}>DevBoiler Status Dashboard</h1>
      <p${leadClass}>Your scaffolded project is ready. Below are the active tooling layers.</p>

      <h2${h2Class}>Active Features</h2>
      <ul${badgeListClass}>
${badges}
      </ul>

      <h2${h2Class}>Global State — Zustand Counter</h2>
      <p${bodyClass}>The counter below is backed by a Zustand store. Navigate to System Architecture
         to confirm the value persists across routes.</p>
      <p${counterValueClass}>Count: {count}</p>
      <div${buttonGroupClass}>
        ${buttonInc}
        ${buttonDec}
        ${buttonReset}
      </div>
    </div>
  );
}

// System Architecture — reads the same Zustand counter, proving persistence
function Architecture() {
  const count = useCounterStore((state) => state.count);

  return (
    <div${archClass}>
      <h1${h1Class}>System Architecture</h1>
      <p${bodyClass}>
        React Router provides client-side routing between these views.
        The URL bar updates without a full page reload, enabling fast
        navigation across the application.
      </p>

      <h2${h2Class}>Cross-Route State Persistence</h2>
      <p${bodyClass}>
        The shared Zustand counter is currently: <strong>${tw ? ' ' : ''}{count}</strong>
      </p>
      <p${tipClass}>
        Return to the Dashboard to modify it — this value will update in real time.
      </p>
    </div>
  );
}

// Main App component with two-route navigation
function App() {
  return (
    <div${appShellClass}>
      <Router>
        <nav${navClass}${navStyle}>
          ${navLinks}
        </nav>
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/architecture" element={<Architecture />} />
        </Routes>
        ${footer}
      </Router>
    </div>
  );
}

export default App;
`;
  }

  /**
   * ESLint flat config that re-exports the template's upstream rules with
   * eslint-config-prettier appended, so Prettier handles formatting.
   */
  private getPrettierMergedEslintConfig(): string {
    return prettierMergedEslintConfigSnippet();
  }

  /**
   * Standalone ESLint flat config mirroring create-vite's react-ts template
   * (with eslint-config-prettier appended). Only used as a defensive fallback
   * when the scaffolded template shipped without an eslint.config.js.
   */
  private getEslintFlatConfig(): string {
    return eslintFlatConfigSnippet();
  }

  private getPrettierConfig(): string {
    return prettierConfigSnippet();
  }

}