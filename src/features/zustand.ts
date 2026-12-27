import fs from 'fs-extra';
import path from 'path';
import { getCounterStore } from '../services/snippets.js';
import { createPlan } from './types.js';
import type {
  FeatureDefinition,
  FeaturePlan,
  FeaturePresence,
  ProjectContext,
} from './types.js';

const PACKAGE_NAME = 'zustand';
const STORE_PATH = 'src/store/counterStore.ts';

function hasZustand(project: ProjectContext): boolean {
  const all = {
    ...(project.packageJson.dependencies ?? {}),
    ...(project.packageJson.devDependencies ?? {}),
  };
  return PACKAGE_NAME in all;
}

async function detect(project: ProjectContext): Promise<FeaturePresence> {
  if (hasZustand(project)) {
    return {
      present: true,
      detail: 'zustand is already listed in package.json',
    };
  }

  if (await fs.pathExists(path.join(project.root, STORE_PATH))) {
    return { present: true, detail: `${STORE_PATH} already exists` };
  }

  return { present: false, detail: 'Zustand is not set up' };
}

async function plan(project: ProjectContext): Promise<FeaturePlan> {
  const result = createPlan(zustandFeature);
  result.packages = [{ name: PACKAGE_NAME, dev: false }];

  const storeExists = await fs.pathExists(path.join(project.root, STORE_PATH));
  if (!storeExists) {
    result.creates.push({
      path: STORE_PATH,
      content: getCounterStore(),
    });
  }

  return result;
}

export const zustandFeature: FeatureDefinition = {
  id: 'zustand',
  label: 'Zustand',
  summary: 'Zustand plus a typed example store (src/store/counterStore.ts)',
  detect,
  plan,
};
