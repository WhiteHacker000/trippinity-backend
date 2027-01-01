import { Router } from 'express';

import { healthRouter } from './health.routes';
import { createMeRouter } from './me.routes';
import type { RateLimitStore } from '../middleware/rateLimit';

export function createApiRouter(authenticatedRateLimitStore?: RateLimitStore): Router {
  const apiRouter = Router();

  apiRouter.use('/health', healthRouter);
  apiRouter.use('/v1', createMeRouter(authenticatedRateLimitStore));
  return apiRouter;
}

export const apiRouter = createApiRouter();
