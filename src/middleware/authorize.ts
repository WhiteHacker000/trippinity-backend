import type { NextFunction, Request, Response } from 'express';

import type { AccountType, OnboardingStatus } from '../services/profileService';
import { ApiError } from '../utils/ApiError';

export interface ProfileAuthorizationRequirements {
  readonly accountTypes?: readonly AccountType[];
  readonly onboardingStatuses?: readonly OnboardingStatus[];
}

export function requireProfileAccess(
  requirements: ProfileAuthorizationRequirements,
) {
  if (
    requirements.accountTypes === undefined &&
    requirements.onboardingStatuses === undefined
  ) {
    throw new TypeError('Profile authorization requires a role or onboarding status');
  }

  const allowedAccountTypes = requirements.accountTypes === undefined
    ? undefined
    : new Set(requirements.accountTypes);
  const allowedOnboardingStatuses = requirements.onboardingStatuses === undefined
    ? undefined
    : new Set(requirements.onboardingStatuses);

  return function authorizeProfile(
    req: Request,
    _res: Response,
    next: NextFunction,
  ): void {
    const profile = req.profile;
    if (!profile) {
      next(ApiError.unauthorized('Authenticated profile is required'));
      return;
    }

    const roleAllowed = allowedAccountTypes === undefined || (
      profile.accountType !== null && allowedAccountTypes.has(profile.accountType)
    );
    const onboardingAllowed = allowedOnboardingStatuses === undefined ||
      allowedOnboardingStatuses.has(profile.onboardingStatus);

    if (!roleAllowed || !onboardingAllowed) {
      next(ApiError.forbidden('Access is not permitted'));
      return;
    }

    next();
  };
}

export function requireRole(...accountTypes: AccountType[]) {
  return requireProfileAccess({ accountTypes });
}

export function requireOnboardingStatus(...onboardingStatuses: OnboardingStatus[]) {
  return requireProfileAccess({ onboardingStatuses });
}
