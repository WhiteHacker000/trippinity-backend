import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';

import { env } from '../config/env';
import { logger } from '../config/logger';
import { ApiError } from '../utils/ApiError';
import { flattenZodError } from '../utils/zodValidation';

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction,
): void {
  let apiError: ApiError;

  if (err instanceof ApiError) {
    apiError = err;
  } else if (err instanceof ZodError) {
    apiError = ApiError.validation(flattenZodError(err));
  } else {
    apiError = ApiError.internal();
  }

  if (apiError.statusCode >= 500) {
    logger.error(
      { err, requestId: req.id, code: apiError.code },
      'Unhandled server error',
    );
  } else {
    logger.warn(
      { requestId: req.id, code: apiError.code, message: apiError.message },
      'Request rejected',
    );
  }

  // In production, never expose internal error details for 5xx responses.
  if (env.isProduction && apiError.statusCode >= 500) {
    res.status(apiError.statusCode).json({
      success: false,
      error: { code: apiError.code, message: apiError.message },
    });
    return;
  }

  res.status(apiError.statusCode).json(apiError.toResponse());
}
