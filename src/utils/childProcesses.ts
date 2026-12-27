import type { ChildProcess } from 'node:child_process';
import spawn from 'cross-spawn';

/**
 * Registry of the child processes the CLI has spawned (scaffolding,
 * installs, ...). Keeping them in one place lets the create command tear
 * everything down when the user interrupts it (Ctrl+C / SIGTERM) so no
 * orphaned package-manager processes are left behind.
 */
const activeChildren = new Set<ChildProcess>();

/**
 * Register a spawned child process for interrupt cleanup
 */
export function trackChildProcess(child: ChildProcess): ChildProcess {
  activeChildren.add(child);
  child.once('close', () => {
    activeChildren.delete(child);
  });
  child.once('error', () => {
    activeChildren.delete(child);
  });
  return child;
}

/**
 * Terminate every still-running child process spawned by the CLI.
 * On Windows cross-spawn starts the package managers through their `.cmd`
 * shims without a shell, so the whole tree is taken down with
 * `taskkill /T /F` instead of killing only the shim process. Spawned through
 * cross-spawn (never a shell) for the same reason.
 */
export function killAllChildProcesses(): void {
  for (const child of [...activeChildren]) {
    activeChildren.delete(child);

    if (
      child.pid === undefined ||
      child.exitCode !== null ||
      child.signalCode !== null
    ) {
      continue;
    }

    if (process.platform === 'win32') {
      spawn.sync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
        stdio: 'ignore',
      });
    } else {
      child.kill('SIGTERM');
    }
  }
}