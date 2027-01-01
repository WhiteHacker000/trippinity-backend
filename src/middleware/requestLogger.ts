import { randomUUID } from 'node:crypto';

import type { NextFunction, Request, Response } from 'express';
import pinoHttp from 'pino-http';

import { logger } from '../config/logger';

export const requestLogger = pinoHttp({
  logger,
  genReqId() {
    return randomUUID();
  },
  customProps: (req) => ({ requestId: req.id }),
  serializers: {
    req(req) {
      return {
        id: req.id,
        method: req.method,
        // Query strings can contain credentials and are omitted from logs.
        url: req.url?.split('?', 1)[0],
        remoteAddress: req.socket.remoteAddress,
      };
    },
  },
  wrapSerializers: false,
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
