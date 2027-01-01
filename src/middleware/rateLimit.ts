import { ipKeyGenerator, rateLimit, type Store } from 'express-rate-limit';
import type { Request, RequestHandler } from 'express';

import { ApiError } from '../utils/ApiError';

export type RateLimitStore = Store;

export interface RateLimiterOptions {
  readonly limit: number;
  readonly windowMs: number;
  readonly store?: RateLimitStore;
  readonly keyGenerator: (request: Request) => string;
}

export function createRateLimiter(options: RateLimiterOptions): RequestHandler {
  return rateLimit({
    limit: options.limit,
    windowMs: options.windowMs,
    ...(options.store ? { store: options.store } : {}),
    keyGenerator: options.keyGenerator,
    standardHeaders: 'draft-6',
    legacyHeaders: false,
    handler(_request, _response, next) {
      next(ApiError.rateLimited());
    },
  });
}

export function requestIpKey(request: Request): string {
  // Express proxy trust remains disabled; req.ip therefore comes from the socket.
  const address = request.ip || request.socket.remoteAddress || 'unknown';
  return `ip:${ipKeyGenerator(address)}`;
}

export function verifiedUserKey(request: Request): string {
  return `user:${request.auth?.userId ?? 'unauthenticated'}`;
}

export function createGeneralApiRateLimiter(store?: RateLimitStore): RequestHandler {
  const limiter = createRateLimiter({
    limit: 300,
    windowMs: 15 * 60_000,
    store,
    keyGenerator: requestIpKey,
  });

  return (req, res, next) => {
    const isHealthRead = (req.method === 'GET' || req.method === 'HEAD') &&
      (req.path === '/health' || req.path === '/health/');
    if (req.method === 'OPTIONS' || isHealthRead) {
      next();
      return;
    }
    limiter(req, res, next);
  };
}

export function createAuthenticatedUserRateLimiter(store?: RateLimitStore): RequestHandler {
  return createRateLimiter({
    limit: 60,
    windowMs: 15 * 60_000,
    store,
    keyGenerator: verifiedUserKey,
  });
}
