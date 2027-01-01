import { Router, type RequestHandler } from 'express';

import { ApiError } from '../utils/ApiError';
import { authenticate } from '../middleware/authenticate';
import { resolveProfile } from '../middleware/resolveProfile';
import {
  createAuthenticatedUserRateLimiter,
  type RateLimitStore,
} from '../middleware/rateLimit';

const getCurrentProfile: RequestHandler = (req, res, next) => {
  const profile = req.profile;
  if (!profile) {
    next(ApiError.unauthorized('Authenticated profile is required'));
    return;
  }

  res.status(200).json({
    success: true,
    data: {
      profile: {
        userId: profile.userId,
        accountType: profile.accountType,
        onboardingStatus: profile.onboardingStatus,
      },
    },
  });
};

export function createMeRouter(rateLimitStore?: RateLimitStore): Router {
  const meRouter = Router();
  const userRateLimiter = createAuthenticatedUserRateLimiter(rateLimitStore);

  // Authentication runs first so the expensive profile service is limited by
  // the verified identity, never by a client-controlled header or request field.
  meRouter.get('/me', authenticate, userRateLimiter, resolveProfile, getCurrentProfile);

  return meRouter;
}

export const meRouter = createMeRouter();
