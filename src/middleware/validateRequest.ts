import type { NextFunction, Request, Response } from 'express';
import type { ZodSchema } from 'zod';

import { ApiError } from '../utils/ApiError';
import { flattenZodError } from '../utils/zodValidation';

export interface ValidationSchemas {
  body?: ZodSchema;
  query?: ZodSchema;
  params?: ZodSchema;
}

export function validateRequest(schemas: ValidationSchemas) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    try {
      if (schemas.body) {
        const result = schemas.body.safeParse(req.body);
        if (!result.success) {
          throw ApiError.validation(flattenZodError(result.error, req.body));
        }
        req.body = result.data;
      }

      if (schemas.query) {
        const result = schemas.query.safeParse(req.query);
        if (!result.success) {
          throw ApiError.validation(flattenZodError(result.error, req.query));
        }
        // Express 5 exposes req.query as a getter; assign defensively.
        Object.defineProperty(req, 'query', {
          value: result.data,
          writable: true,
          configurable: true,
          enumerable: true,
        });
      }

      if (schemas.params) {
        const result = schemas.params.safeParse(req.params);
        if (!result.success) {
          throw ApiError.validation(flattenZodError(result.error, req.params));
        }
        req.params = result.data as typeof req.params;
      }

      next();
    } catch (err) {
      next(err);
    }
  };
}
