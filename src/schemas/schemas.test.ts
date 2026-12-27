import { describe, expect, it } from 'vitest';
import {
  createOptionsSchema,
  packageManagerSchema,
  projectNameSchema,
  validateProjectName,
} from './index.js';

describe('projectNameSchema', () => {
  it('accepts letters, numbers, hyphens, and underscores', () => {
    expect(projectNameSchema.safeParse('my-app_2').success).toBe(true);
  });

  it('accepts a name at the 214-character limit', () => {
    expect(projectNameSchema.safeParse('a'.repeat(214)).success).toBe(true);
  });

  it('rejects an empty name', () => {
    const result = projectNameSchema.safeParse('');
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.code).toBe('too_small');
  });

  it('rejects names containing spaces', () => {
    const result = projectNameSchema.safeParse('my app');
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.code).toBe('invalid_format');
    expect(result.error?.issues[0]?.message).toBe(
      'Project name can only contain letters, numbers, hyphens, and underscores'
    );
  });

  it('rejects names containing dots', () => {
    const result = projectNameSchema.safeParse('my.app');
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.code).toBe('invalid_format');
  });

  it('rejects names longer than 214 characters', () => {
    const result = projectNameSchema.safeParse('a'.repeat(215));
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.code).toBe('too_big');
  });
});

describe('packageManagerSchema', () => {
  it('accepts the supported package managers', () => {
    expect(packageManagerSchema.safeParse('npm').success).toBe(true);
    expect(packageManagerSchema.safeParse('pnpm').success).toBe(true);
    expect(packageManagerSchema.safeParse('yarn').success).toBe(true);
  });

  it('rejects unsupported package managers such as bun', () => {
    const result = packageManagerSchema.safeParse('bun');
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe(
      "Invalid enum value. Expected 'npm' | 'pnpm' | 'yarn', received 'bun'"
    );
  });
});

describe('createOptionsSchema', () => {
  it('applies the headless defaults (npm, no features, install enabled)', () => {
    expect(createOptionsSchema.parse({ name: 'my-app_2' })).toEqual({
      name: 'my-app_2',
      packageManager: 'npm',
      skipInstall: false,
      addTailwind: false,
      addZustand: false,
      addReactRouter: false,
      addEslintPrettier: false,
    });
  });

  it('rejects an invalid package manager', () => {
    expect(
      createOptionsSchema.safeParse({ name: 'my-app_2', packageManager: 'bun' })
        .success
    ).toBe(false);
  });
});

describe('validateProjectName', () => {
  it('reports valid names', () => {
    expect(validateProjectName('my-app_2')).toEqual({ valid: true });
  });

  it('reports an error message for invalid names', () => {
    const result = validateProjectName('my.app');
    expect(result.valid).toBe(false);
    expect(result.error).toBeTruthy();
  });
});
