import type { RequestHandler } from 'express';

import { authenticate } from '../middleware/authenticate';
import { resolveProfile } from '../middleware/resolveProfile';

/** Returns route handlers in the required authentication/profile/policy/controller order. */
export function profileProtectedRoute(
  controller: RequestHandler,
  ...authorizationMiddleware: RequestHandler[]
): RequestHandler[] {
  return [authenticate, resolveProfile, ...authorizationMiddleware, controller];
}
