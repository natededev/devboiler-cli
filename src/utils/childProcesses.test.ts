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

    expect(child.exitCode).not.toBeNull();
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
