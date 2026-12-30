import type { NextFunction, Request, Response } from 'express';

import { getProfileForUser } from '../services/profileService';
import { ApiError } from '../utils/ApiError';

const bearerHeaderPattern = /^Bearer +([A-Za-z0-9\-._~+/]+=*)$/i;

function authorizationHeaderCount(rawHeaders: readonly string[]): number {
  let count = 0;
  for (let index = 0; index < rawHeaders.length; index += 2) {
    if (rawHeaders[index]?.toLowerCase() === 'authorization') count += 1;
  }
  return count;
}

function getPreviouslyVerifiedContext(req: Request): { userId: string; accessToken: string } {
  if (!req.auth) {
    throw ApiError.unauthorized('Authentication is required before profile resolution');
  }

  if (authorizationHeaderCount(req.rawHeaders) !== 1) {
    throw ApiError.unauthorized('A single verified Authorization header is required');
  }

  const authorization = req.get('authorization');
  const token = authorization ? bearerHeaderPattern.exec(authorization)?.[1] : undefined;
  if (!token) {
    throw ApiError.unauthorized('A valid Bearer token is required for profile resolution');
  }

  return { userId: req.auth.userId, accessToken: token };
}

export function resolveProfile(req: Request, _res: Response, next: NextFunction): void {
  let context: { userId: string; accessToken: string };

  try {
    context = getPreviouslyVerifiedContext(req);
  } catch (error) {
    next(error);
    return;
  }

  void Promise.resolve()
    .then(() => getProfileForUser(context.userId, context.accessToken))
    .then((profile) => {
      req.profile = profile;
      next();
    })
    .catch((error: unknown) => next(error));
}
