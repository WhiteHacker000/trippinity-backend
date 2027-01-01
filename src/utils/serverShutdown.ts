export interface ShutdownServer {
  close(callback: (error?: Error) => void): void;
  closeAllConnections(): void;
}

export interface ShutdownOptions {
  readonly timeoutMs: number;
  readonly exit: (code: number) => void;
  readonly onStarted?: (signal: string) => void;
  readonly onClosed?: () => void;
  readonly onTimedOut?: () => void;
  readonly onError?: (error: Error) => void;
}

export function createShutdownHandler(
  server: ShutdownServer,
  options: ShutdownOptions,
): (signal: string) => void {
  let shuttingDown = false;

  return (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    options.onStarted?.(signal);

    const forceTimer = setTimeout(() => {
      options.onTimedOut?.();
      server.closeAllConnections();
      options.exit(1);
    }, options.timeoutMs);
    forceTimer.unref();

    server.close((error) => {
      clearTimeout(forceTimer);
      if (error) {
        options.onError?.(error);
        server.closeAllConnections();
        options.exit(1);
        return;
      }
      options.onClosed?.();
      options.exit(0);
    });
  };
}
