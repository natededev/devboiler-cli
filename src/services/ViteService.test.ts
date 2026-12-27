import { describe, expect, it } from 'vitest';
import {
  PINNED_CREATE_VITE_VERSION,
  buildCreateViteCommand,
  resolveCreateViteVersion,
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
