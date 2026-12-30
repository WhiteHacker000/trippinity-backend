import { Router, type RequestHandler } from 'express';

import { ApiError } from '../utils/ApiError';
import { profileProtectedRoute } from './protectedRoute';

export const meRouter = Router();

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

meRouter.get('/me', ...profileProtectedRoute(getCurrentProfile));
