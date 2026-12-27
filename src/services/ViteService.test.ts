import { describe, expect, it } from 'vitest';
import {
  PINNED_CREATE_VITE_VERSION,
  buildCreateViteCommand,
  resolveCreateViteVersion,
  validateCreateViteSelector,
} from './ViteService.js';

describe('create-vite command', () => {
  it('pins an exact version instead of latest', () => {
    expect(PINNED_CREATE_VITE_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
    expect(PINNED_CREATE_VITE_VERSION).not.toBe('latest');
    expect(PINNED_CREATE_VITE_VERSION).toBe('9.4.2');
  });

  it('uses npx with the pinned create-vite for npm', () => {
    const command = buildCreateViteCommand('npm', 'my-app', {}, '9.4.2');
    expect(command.cmd).toBe('npx');
    expect(command.args).toEqual([
      '--yes',
      'create-vite@9.4.2',
      'my-app',
      '--template',
      'react-ts',
      '--no-interactive',
    ]);
    expect(command.note).toBeUndefined();
  });

  it('uses pnpm dlx with the pinned create-vite for pnpm', () => {
    const command = buildCreateViteCommand('pnpm', 'my-app', {}, '9.4.2');
    expect(command.cmd).toBe('pnpm');
    expect(command.args.slice(0, 2)).toEqual(['dlx', 'create-vite@9.4.2']);
  });

  it('uses yarn dlx on Yarn 2+', () => {
    const command = buildCreateViteCommand('yarn', 'my-app', {}, '9.4.2', 4);
    expect(command.cmd).toBe('yarn');
    expect(command.args.slice(0, 2)).toEqual(['dlx', 'create-vite@9.4.2']);
    expect(command.note).toBeUndefined();
  });

  it('falls back to npx on Yarn 1, which cannot run a pinned yarn create', () => {
    const command = buildCreateViteCommand('yarn', 'my-app', {}, '9.4.2', 1);
    expect(command.cmd).toBe('npx');
    expect(command.args.slice(0, 2)).toEqual(['--yes', 'create-vite@9.4.2']);
    expect(command.note).toContain('Yarn 1');
  });

  it('adds the ESLint flag only when requested', () => {
    const without = buildCreateViteCommand('npm', 'app', {}, '9.4.2');
    expect(without.args).not.toContain('--eslint');

    const withEslint = buildCreateViteCommand(
      'npm',
      'app',
      { eslint: true },
      '9.4.2'
    );
    expect(withEslint.args).toContain('--eslint');
  });
});

describe('DEVBOILER_CREATE_VITE override', () => {
  it('defaults to the pinned version', () => {
    expect(resolveCreateViteVersion({})).toBe(PINNED_CREATE_VITE_VERSION);
  });

  it('honours the override, including dist-tags, and trims whitespace', () => {
    expect(resolveCreateViteVersion({ DEVBOILER_CREATE_VITE: '9.3.4' })).toBe(
      '9.3.4'
    );
    expect(resolveCreateViteVersion({ DEVBOILER_CREATE_VITE: ' latest ' })).toBe(
      'latest'
    );
  });

  it('ignores an empty override', () => {
    expect(resolveCreateViteVersion({ DEVBOILER_CREATE_VITE: '   ' })).toBe(
      PINNED_CREATE_VITE_VERSION
    );
  });
});

describe('DEVBOILER_CREATE_VITE validation', () => {
  it('accepts plain versions', () => {
    for (const value of [
      '9.4.2',
      'v9.4.2',
      '0.0.1',
      '9.4.2-beta.1',
      '9.4.2+build.7',
      ' 9.4.2 ',
    ]) {
      expect(validateCreateViteSelector(value), value).toBeNull();
    }
  });

  it('accepts dist-tags', () => {
    for (const value of ['latest', 'next', 'beta', 'rc-1', 'canary.2']) {
      expect(validateCreateViteSelector(value), value).toBeNull();
    }
  });

  it('rejects ranges, npm specs, paths and shell metacharacters', () => {
    for (const value of [
      '',
      '   ',
      '9.4',
      '^9.0.0',
      '~9.4.2',
      '>=9',
      'latest; rm -rf /',
      '9.4.2 && calc',
      'latest beta',
      '../create-vite',
      'a/b',
      'create-vite@9.4.2',
      'http://example.com/create-vite.tgz',
      '9.4.2 9.3.0',
    ]) {
      expect(validateCreateViteSelector(value), value).not.toBeNull();
    }
  });

  it('throws a clear error for an invalid override', () => {
    expect(() =>
      resolveCreateViteVersion({ DEVBOILER_CREATE_VITE: '^9.0.0' })
    ).toThrow(
      'Invalid DEVBOILER_CREATE_VITE value "^9.0.0". Use a plain version (e.g. 9.4.2) or a dist-tag (e.g. latest, next, beta).'
    );
  });

  it('accepts a plain version or a dist-tag override', () => {
    expect(resolveCreateViteVersion({ DEVBOILER_CREATE_VITE: '9.3.4' })).toBe(
      '9.3.4'
    );
    expect(resolveCreateViteVersion({ DEVBOILER_CREATE_VITE: ' beta ' })).toBe(
      'beta'
    );
  });
});
