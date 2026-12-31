import { spawn, type ChildProcess } from 'node:child_process';

import { describe, expect, it } from 'vitest';

import { startChildWithReadiness, stopChild } from './integration/childLifecycle';

function launchNode(script: string): ChildProcess {
  return spawn(process.execPath, ['-e', script], {
    env: { NODE_ENV: 'test' },
    stdio: ['ignore', 'pipe', 'ignore'],
  });
}

function expectTerminated(child: ChildProcess): void {
  expect(child.exitCode !== null || child.signalCode !== null).toBe(true);
}

describe('integration child process lifecycle', () => {
  it('terminates a child that exits before readiness', async () => {
    let child: ChildProcess | undefined;
    await expect(startChildWithReadiness(() => {
      child = launchNode('process.exit(9)');
      return child;
    })).rejects.toThrow('Integration child failed to become ready');
    if (!child) throw new Error('Child process was not created');
    expectTerminated(child);
  });

  it('handles a child-process startup error and waits for it to close', async () => {
    let child: ChildProcess | undefined;
    await expect(startChildWithReadiness(() => {
      child = spawn('/definitely/missing/trippinity-node', [], {
        env: { NODE_ENV: 'test' },
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      return child;
    }, 250)).rejects.toThrow('Integration child failed to become ready');
    if (!child) throw new Error('Child process was not created');
    expectTerminated(child);
  });

  it('terminates a child that emits an invalid readiness response', async () => {
    let child: ChildProcess | undefined;
    await expect(startChildWithReadiness(() => {
      child = launchNode("process.stdout.write('READY:not-a-port\\n'); setInterval(() => {}, 1000)");
      return child;
    })).rejects.toThrow('Integration child failed to become ready');
    if (!child) throw new Error('Child process was not created');
    expectTerminated(child);
  });

  it('terminates a child when the readiness deadline expires', async () => {
    let child: ChildProcess | undefined;
    await expect(startChildWithReadiness(() => {
      child = launchNode('setInterval(() => {}, 1000)');
      return child;
    }, 25)).rejects.toThrow('Integration child failed to become ready');
    if (!child) throw new Error('Child process was not created');
    expectTerminated(child);
  });

  it('surfaces an unexpected launch rejection without creating a child', async () => {
    await expect(startChildWithReadiness(() => {
      throw new Error('test-only launcher rejection');
    })).rejects.toThrow('Integration child failed to become ready');
  });

  it('starts successfully and awaits normal graceful teardown', async () => {
    const child = launchNode(
      "process.stdout.write('READY:45679\\n'); setInterval(() => {}, 1000)",
    );
    const started = await startChildWithReadiness(() => child);
    expect(started.port).toBe(45_679);
    await stopChild(child, 250);
    expect(child.signalCode).toBe('SIGTERM');
  });

  it('uses bounded forced termination if graceful shutdown does not finish', async () => {
    const child = launchNode(
      "process.on('SIGTERM', () => {}); process.stdout.write('READY:45678\\n'); setInterval(() => {}, 1000)",
    );
    const started = await startChildWithReadiness(() => child);
    expect(started.port).toBe(45_678);
    await stopChild(child, 25);
    expect(child.signalCode).toBe('SIGKILL');
  });
});
