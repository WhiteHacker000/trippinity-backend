import express, { type Application } from 'express';
import helmet from 'helmet';

import { corsMiddleware } from './config/cors';
import { errorHandler } from './middleware/errorHandler';
import { notFoundHandler } from './middleware/notFound';
import { attachRequestId, requestLogger } from './middleware/requestLogger';
import { apiRouter } from './routes';

export function createApp(): Application {
  const app = express();

  app.disable('x-powered-by');

  app.use(requestLogger);
  app.use(attachRequestId);

  app.use(helmet());
  app.use(corsMiddleware);
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false }));

  app.use('/api', apiRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

export const app = createApp();