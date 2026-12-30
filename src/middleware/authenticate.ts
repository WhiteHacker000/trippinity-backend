import type { NextFunction, Request, Response } from 'express';

import { verifyAccessToken } from '../services/jwtVerifier';
import { ApiError } from '../utils/ApiError';

const bearerHeaderPattern = /^Bearer +([A-Za-z0-9\-._~+/]+=*)$/i;

function countAuthorizationHeaders(rawHeaders: readonly string[]): number {
  let count = 0;
  for (let index = 0; index < rawHeaders.length; index += 2) {
    if (rawHeaders[index]?.toLowerCase() === 'authorization') count += 1;
  }
  return count;
}

export function authenticate(req: Request, _res: Response, next: NextFunction): void {
  const authorizationCount = countAuthorizationHeaders(req.rawHeaders);
  if (authorizationCount !== 1) {
    const message = authorizationCount === 0
      ? 'Authorization header is required'
      : 'Exactly one Authorization header is allowed';
    next(ApiError.unauthorized(message));
    return;
  }

  const authorization = req.get('authorization');
  if (!authorization) {
    next(ApiError.unauthorized('Authorization header is invalid'));
    return;
  }

  const match = bearerHeaderPattern.exec(authorization);
  const token = match?.[1];
  if (!token) {
    next(ApiError.unauthorized('Authorization header must contain a Bearer token'));
    return;
  }

  void Promise.resolve()
    .then(() => verifyAccessToken(token))
    .then((identity) => {
      req.auth = identity;
      next();
    })
    .catch((err: unknown) => next(err));
}
