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
  } else if (isBodyParserError(err)) {
    apiError = new ApiError(err.status, err.status === 413 ? 'PAYLOAD_TOO_LARGE' : 'BAD_REQUEST',
      err.status === 413 ? 'Request body is too large' : 'Request body is invalid');
  } else {
    apiError = ApiError.internal();
  }

  if (apiError.statusCode >= 500) {
    logger.error(
      {
        errorType: err instanceof Error ? err.name : 'UnknownError',
        requestId: req.id,
        code: apiError.code,
      },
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

function isBodyParserError(error: unknown): error is { status: number; type: string } {
  if (typeof error !== 'object' || error === null) return false;
  const candidate = error as { status?: unknown; type?: unknown };
  return (candidate.status === 400 && candidate.type === 'entity.parse.failed') ||
    (candidate.status === 413 && candidate.type === 'entity.too.large');
}
