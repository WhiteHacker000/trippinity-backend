import express, { type Application } from 'express';
import helmet from 'helmet';

import { env } from './config/env';
import { corsMiddleware } from './config/cors';
import { errorHandler } from './middleware/errorHandler';
import { notFoundHandler } from './middleware/notFound';
import { attachRequestId, requestLogger } from './middleware/requestLogger';
import { createGeneralApiRateLimiter, type RateLimitStore } from './middleware/rateLimit';
import { createApiRouter } from './routes';

export function createApp(options: {
  apiRateLimitStore?: RateLimitStore;
  authenticatedRateLimitStore?: RateLimitStore;
} = {}): Application {
  const app = express();

  app.disable('x-powered-by');

  app.use(requestLogger);
  app.use(attachRequestId);

  app.use(helmet({
    hsts: env.isProduction ? { maxAge: 31_536_000, includeSubDomains: true } : false,
  }));
  app.use(corsMiddleware);
  app.use('/api', createGeneralApiRateLimiter(options.apiRateLimitStore));
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false, limit: '100kb', parameterLimit: 100 }));

  app.use('/api', createApiRouter(options.authenticatedRateLimitStore));

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

export const app = createApp();
