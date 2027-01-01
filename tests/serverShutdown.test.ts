import { describe, expect, it, vi } from 'vitest';

import { createShutdownHandler, type ShutdownServer } from '../src/utils/serverShutdown';

function createFakeServer(close: ShutdownServer['close']) {
  const closeAllConnections = vi.fn();
  return {
    server: { close, closeAllConnections } satisfies ShutdownServer,
    closeAllConnections,
  };
}

describe('bounded server shutdown', () => {
  it('waits for graceful close and exits successfully once', () => {
    let closeCallback: ((error?: Error) => void) | undefined;
    const { server, closeAllConnections } = createFakeServer((callback) => {
      closeCallback = callback;
    });
    const exit = vi.fn();
    const started = vi.fn();
    const closed = vi.fn();
    const shutdown = createShutdownHandler(server, {
      timeoutMs: 1_000,
      exit,
      onStarted: started,
      onClosed: closed,
    });

    shutdown('SIGTERM');
    shutdown('SIGINT');
    expect(started).toHaveBeenCalledTimes(1);
    expect(exit).not.toHaveBeenCalled();
    closeCallback?.();

    expect(closed).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(0);
    expect(closeAllConnections).not.toHaveBeenCalled();
  });

  it('force-closes connections and exits nonzero when draining exceeds the deadline', async () => {
    vi.useFakeTimers();
    try {
      const { server, closeAllConnections } = createFakeServer(() => undefined);
      const exit = vi.fn();
      const timedOut = vi.fn();
      const shutdown = createShutdownHandler(server, {
        timeoutMs: 50,
        exit,
        onTimedOut: timedOut,
      });

      shutdown('SIGTERM');
      await vi.advanceTimersByTimeAsync(50);

      expect(timedOut).toHaveBeenCalledTimes(1);
      expect(closeAllConnections).toHaveBeenCalledTimes(1);
      expect(exit).toHaveBeenCalledWith(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('force-closes and exits nonzero when server close reports an error', () => {
    const { server, closeAllConnections } = createFakeServer((callback) => {
      callback(new Error('synthetic close failure'));
    });
    const exit = vi.fn();
    const onError = vi.fn();
    createShutdownHandler(server, { timeoutMs: 1_000, exit, onError })('SIGINT');

    expect(onError).toHaveBeenCalledTimes(1);
    expect(closeAllConnections).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(1);
  });
});
