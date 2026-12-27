import fs from 'fs-extra';
import path from 'path';
import { createPlan } from './types.js';
import type {
  FeatureDefinition,
  FeaturePlan,
  FeaturePresence,
  ProjectContext,
} from './types.js';

const PACKAGES = ['react-router-dom'];
const ROUTER_PATH = 'src/router.tsx';

/**
 * Small createBrowserRouter example. Deliberately standalone: App.tsx and
 * main.tsx are never modified, so the user decides how to mount the router.
 */
export function getRouterExample(): string {
  return `import { createBrowserRouter } from 'react-router-dom';

function Home() {
  return <h1>Home</h1>;
}

function About() {
  return <h1>About</h1>;
}

export const router = createBrowserRouter([
  { path: '/', element: <Home /> },
  { path: '/about', element: <About /> },
]);
`;
}

function hasRouterPackage(project: ProjectContext): string | undefined {
  const all = {
    ...(project.packageJson.dependencies ?? {}),
    ...(project.packageJson.devDependencies ?? {}),
  };
  return ['react-router-dom', 'react-router'].find((pkg) => pkg in all);
}

async function detect(project: ProjectContext): Promise<FeaturePresence> {
  const installed = hasRouterPackage(project);
  if (installed) {
    return {
      present: true,
      detail: `${installed} is already listed in package.json`,
    };
  }

  if (await fs.pathExists(path.join(project.root, ROUTER_PATH))) {
    return { present: true, detail: `${ROUTER_PATH} already exists` };
  }

  return { present: false, detail: 'React Router is not set up' };
}

async function plan(project: ProjectContext): Promise<FeaturePlan> {
  const result = createPlan(reactRouterFeature);
  result.packages = PACKAGES.map((name) => ({ name, dev: false }));

  if (!(await fs.pathExists(path.join(project.root, ROUTER_PATH)))) {
    result.creates.push({ path: ROUTER_PATH, content: getRouterExample() });
  }

  result.notes.push(
    'To mount the router, add these two imports to src/main.tsx:',
    "  import { RouterProvider } from 'react-router-dom';",
    "  import { router } from './router';",
    'and render <RouterProvider router={router} /> instead of <App />.'
  );
  result.notes.push('App.tsx and main.tsx were not modified.');

  return result;
}

export const reactRouterFeature: FeatureDefinition = {
  id: 'react-router',
  label: 'React Router',
  summary: 'React Router with a createBrowserRouter example (src/router.tsx)',
  detect,
  plan,
};
