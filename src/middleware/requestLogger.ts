import { randomUUID } from 'node:crypto';

import type { NextFunction, Request, Response } from 'express';
import pinoHttp from 'pino-http';

import { logger } from '../config/logger';

export const requestLogger = pinoHttp({
  logger,
  genReqId(req, _res) {
    const incoming = req.headers['x-request-id'];
    if (typeof incoming === 'string' && incoming.trim().length > 0) {
      return incoming;
    }
    return randomUUID();
  },
  customProps: (req) => ({ requestId: req.id }),
  // Bodies are never logged by default; pino-http logs method/url/status/time only.
  autoLogging: true,
});

export function attachRequestId(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  if (req.id) {
    res.setHeader('X-Request-Id', String(req.id));
  }
  next();
}