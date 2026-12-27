import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { spawnMock, syncMock } = vi.hoisted(() => ({
  spawnMock: vi.fn(),
  syncMock: vi.fn(),
}));

// cross-spawn is replaced before the services import it.
vi.mock('cross-spawn', () => ({
  default: Object.assign(spawnMock, { sync: syncMock }),
  __esModule: true,
}));

import { PackageManagerService } from './PackageManagerService.js';
import { ViteService, detectYarnMajor } from './ViteService.js';

interface FakeChild extends EventEmitter {
  pid: number;
  exitCode: number | null;
  signalCode: NodeJS.Signals | null;
  stdout: null;
  stderr: null;
}

/** Minimal ChildProcess stand-in: only the events the services listen to. */
function fakeChild(pid = 4242): FakeChild {
  const child = new EventEmitter() as FakeChild;
  child.pid = pid;
  child.exitCode = null;
  child.signalCode = null;
  child.stdout = null;
  child.stderr = null;
  return child;
}

type SpawnCall = [
  command: string,
  args: string[],
  options: Record<string, unknown>,
];

function lastSpawnCall(): SpawnCall {
  const call = spawnMock.mock.calls.at(-1);
  if (!call) {
    throw new Error('cross-spawn was not called');
  }
  return call as SpawnCall;
}

describe('spawned commands (cross-spawn, never a shell)', () => {
  afterEach(() => {
    spawnMock.mockReset();
    syncMock.mockReset();
  });

  it('scaffolds through cross-spawn without a shell option', async () => {
    const child = fakeChild();
    spawnMock.mockImplementationOnce(() => child);

    const pending = new ViteService('npm').scaffold('my app', {
      eslint: true,
    });

    const [command, args, options] = lastSpawnCall();
    expect(command).toBe('npx');
    expect(args).toEqual([
      '--yes',
      'create-vite@9.4.2',
      'my app',
      '--template',
      'react-ts',
      '--no-interactive',
      '--eslint',
    ]);
    expect(options).toEqual({ stdio: 'inherit' });
    expect(options).not.toHaveProperty('shell');

    child.emit('close', 0);
    await expect(pending).resolves.toBeUndefined();
  });

  it('keeps the scaffolding exit code in the failure message', async () => {
    const child = fakeChild();
    spawnMock.mockImplementationOnce(() => child);

    const pending = new ViteService('npm').scaffold('my-app');
    child.emit('close', 7);

    await expect(pending).rejects.toThrow(
      'Vite scaffolding failed with exit code 7'
    );
  });

  it('rejects when the scaffolder cannot be started', async () => {
    const child = fakeChild();
    spawnMock.mockImplementationOnce(() => child);

    const pending = new ViteService('npm').scaffold('my-app');
    child.emit('error', new Error('spawn npx ENOENT'));

    await expect(pending).rejects.toThrow(
      'Failed to start Vite scaffolding: spawn npx ENOENT'
    );
  });

  it('installs dependencies with the selected package manager and a space-containing cwd', async () => {
    const child = fakeChild();
    spawnMock.mockImplementationOnce(() => child);
    const cwd = 'C:\\Temp\\my apps\\with spaces';

    const pending = new PackageManagerService('pnpm').install(cwd);

    const [command, args, options] = lastSpawnCall();
    expect(command).toBe('pnpm');
    expect(args).toEqual(['install']);
    expect(options).toEqual({ cwd, stdio: 'inherit' });
    expect(options).not.toHaveProperty('shell');

    child.emit('close', 0);
    await expect(pending).resolves.toBeUndefined();
  });

  it('adds dev packages with -D and reports install failures', async () => {
    const child = fakeChild();
    spawnMock.mockImplementationOnce(() => child);

    const pending = new PackageManagerService('npm').addPackages(
      ['tailwindcss', '@tailwindcss/vite'],
      'C:\\Temp\\my app',
      true
    );

    const [command, args, options] = lastSpawnCall();
    expect(command).toBe('npm');
    expect(args).toEqual(['install', '-D', 'tailwindcss', '@tailwindcss/vite']);
    expect(options).not.toHaveProperty('shell');

    child.emit('close', 1);
    await expect(pending).rejects.toThrow('npm add failed with code 1');
  });

  it('does not spawn anything for an empty package list', async () => {
    await new PackageManagerService('yarn').addPackages([], 'C:\\Temp', true);
    expect(spawnMock).not.toHaveBeenCalled();
  });

  it('detects the yarn major through cross-spawn.sync without a shell', () => {
    syncMock.mockReturnValue({ error: undefined, status: 0, stdout: '4.1.0\n' });

    expect(detectYarnMajor()).toBe(4);

    const [command, args, options] = syncMock.mock.calls[0] as SpawnCall;
    expect(command).toBe('yarn');
    expect(args).toEqual(['--version']);
    expect(options).not.toHaveProperty('shell');
  });

  it('returns null when yarn is missing or fails', () => {
    syncMock.mockReturnValue({
      error: new Error('spawn yarn ENOENT'),
      status: null,
      stdout: null,
    });
    expect(detectYarnMajor()).toBeNull();

    syncMock.mockReturnValue({ error: undefined, status: 1, stdout: '' });
    expect(detectYarnMajor()).toBeNull();
  });

  it('uses the npx fallback for Yarn 1 and yarn dlx for Yarn 4', async () => {
    syncMock.mockReturnValue({ status: 0, stdout: '1.22.22\n' });
    const yarn1Child = fakeChild();
    spawnMock.mockImplementationOnce(() => yarn1Child);

    const yarn1 = new ViteService('yarn').scaffold('my-app');
    const [yarn1Command, yarn1Args] = lastSpawnCall();
    expect(yarn1Command).toBe('npx');
    expect(yarn1Args).toContain('create-vite@9.4.2');
    yarn1Child.emit('close', 0);
    await yarn1;

    syncMock.mockReturnValue({ status: 0, stdout: '4.1.0\n' });
    const yarn4Child = fakeChild();
    spawnMock.mockImplementationOnce(() => yarn4Child);

    const yarn4 = new ViteService('yarn').scaffold('my-app');
    const [yarn4Command, yarn4Args] = lastSpawnCall();
    expect(yarn4Command).toBe('yarn');
    expect(yarn4Args.slice(0, 2)).toEqual(['dlx', 'create-vite@9.4.2']);
    yarn4Child.emit('close', 0);
    await yarn4;
  });
});

