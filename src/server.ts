import type { Server } from 'node:http';

import { createApp } from './app';
import { env } from './config/env';
import { logger } from './config/logger';
import { createShutdownHandler } from './utils/serverShutdown';

const app = createApp();

const server: Server = app.listen(env.PORT, () => {
  logger.info(
    { port: env.PORT, env: env.NODE_ENV },
    `Trippnity API listening on port ${env.PORT}`,
  );
});

// Explicitly bound header parsing and keep-alive lifetimes while retaining a
// generous whole-request deadline for the current small JSON API.
server.headersTimeout = 60_000;
server.requestTimeout = 120_000;
server.keepAliveTimeout = 5_000;

server.on('error', (err) => {
  logger.fatal({ err }, 'Server failed to start');
  process.exit(1);
});

const shutdown = createShutdownHandler(server, {
  timeoutMs: 10_000,
  exit: (code) => process.exit(code),
  onStarted: (signal) => logger.info({ signal }, 'Shutting down server'),
  onClosed: () => logger.info('Server closed gracefully'),
  onTimedOut: () => logger.error('Forced shutdown after timeout'),
  onError: (err) => logger.error({ errorType: err.name }, 'Error while closing server'),
});

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

process.on('uncaughtException', (err) => {
  logger.fatal({ errorType: err.name }, 'Uncaught exception');
  process.exit(1);
});

process.on('unhandledRejection', (reason) => {
  logger.fatal(
    { errorType: reason instanceof Error ? reason.name : typeof reason },
    'Unhandled promise rejection',
  );
  process.exit(1);
});

export { server };
