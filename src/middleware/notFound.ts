import type { NextFunction, Request, Response } from 'express';

import { ApiError } from '../utils/ApiError';

export function notFoundHandler(
  _req: Request,
  _res: Response,
  next: NextFunction,
): void {
  next(
    new ApiError(404, 'NOT_FOUND', 'Route not found'),
  );
}
