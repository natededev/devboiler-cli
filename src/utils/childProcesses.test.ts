import spawn from 'cross-spawn';
import { describe, expect, it } from 'vitest';
import { killAllChildProcesses, trackChildProcess } from './childProcesses.js';

/**
 * Real-process tests: a tracked child must be killed by the interrupt cleanup
 * path. This is what keeps Ctrl+C from leaving package-manager processes
 * behind now that children are spawned through cross-spawn (no shell wrapper).
 */
describe('child process tracking', () => {
  it('tracks a spawned child and terminates it during cleanup', async () => {
    const child = trackChildProcess(
      spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000);'], {
        stdio: 'ignore',
      })
    );
    expect(typeof child.pid).toBe('number');

    const closed = new Promise<void>((resolve) => {
      child.once('close', () => resolve());
    });

    killAllChildProcesses();
    await closed;

    // A child killed by a signal reports `signalCode` with a null `exitCode`
    // on POSIX; Windows' taskkill reports an exit code instead. Either one
    // proves the cleanup terminated the process.
    expect(
      child.exitCode !== null || child.signalCode !== null,
      `expected the child to be terminated, got exitCode=${child.exitCode} signalCode=${child.signalCode}`
    ).toBe(true);

    if (process.platform !== 'win32') {
      expect(child.signalCode).toBe('SIGTERM');
    }
  }, 20000);

  it('is a no-op for children that already exited', async () => {
    const child = trackChildProcess(
      spawn(process.execPath, ['-e', 'process.exit(0)'], { stdio: 'ignore' })
    );
    await new Promise<void>((resolve) => {
      child.once('close', () => resolve());
    });

    expect(() => killAllChildProcesses()).not.toThrow();
  }, 20000);
});
