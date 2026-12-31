import type { ChildProcess } from 'node:child_process';

interface StartedChild {
  readonly child: ChildProcess;
  readonly port: number;
}

export async function startChildWithReadiness(
  launch: () => ChildProcess,
  timeoutMs = 10_000,
): Promise<StartedChild> {
  let child: ChildProcess | undefined;
  try {
    child = launch();
    const port = await waitForReadiness(child, timeoutMs);
    return { child, port };
  } catch {
    if (child) {
      try {
        await stopChild(child, 500);
      } catch {
        throw new Error('Integration child failed to start and could not be stopped');
      }
    }
    throw new Error('Integration child failed to become ready');
  }
}

function waitForReadiness(child: ChildProcess, timeoutMs: number): Promise<number> {
  return new Promise((resolve, reject) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      reject(new Error('Child exited before readiness'));
      return;
    }
    const stdout = child.stdout;
    if (!stdout) {
      reject(new Error('Child stdout is unavailable'));
      return;
    }

    let output = '';
    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      stdout.off('data', onData);
      child.off('error', onError);
      child.off('exit', onExit);
    };
    const fail = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('Child readiness failed'));
    };
    const onData = (chunk: Buffer) => {
      output += chunk.toString('utf8');
      if (output.length > 4096) {
        fail();
        return;
      }
      const readinessLine = output.split(/\r?\n/u).find((line) => line.startsWith('READY:'));
      if (readinessLine) {
        const match = /^READY:(\d+)$/u.exec(readinessLine);
        const port = Number(match?.[1]);
        if (!Number.isInteger(port) || port < 1 || port > 65_535) {
          fail();
          return;
        }
        settled = true;
        cleanup();
        resolve(port);
      }
    };
    const onError = () => fail();
    const onExit = () => fail();
    const timer = setTimeout(fail, timeoutMs);
    stdout.on('data', onData);
    child.once('error', onError);
    child.once('exit', onExit);
  });
}

export async function stopChild(child: ChildProcess, graceMs = 1_000): Promise<void> {
  // `spawn` can fail before a PID is assigned. In that case there is nothing
  // to signal, but still wait briefly for Node to report the child's close.
  if (child.pid === undefined) {
    const closed = await waitForClose(child, graceMs, () => undefined);
    if (!closed) throw new Error('Integration child failed to close after startup error');
    return;
  }

  let closed = await waitForClose(child, graceMs, () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
  });
  if (closed) return;

  closed = await waitForClose(child, graceMs, () => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  });
  if (!closed) throw new Error('Integration child did not exit after forced termination');
}

function waitForClose(
  child: ChildProcess,
  timeoutMs: number,
  terminate: () => void,
): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      child.off('close', onClose);
    };
    const finish = (value: boolean) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };
    const onClose = () => finish(true);
    const timer = setTimeout(() => finish(false), timeoutMs);
    child.once('close', onClose);
    terminate();
    if (child.exitCode !== null || child.signalCode !== null) finish(true);
  });
}
