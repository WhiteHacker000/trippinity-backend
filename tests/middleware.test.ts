import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { errorHandler } from '../src/middleware/errorHandler';
import { notFoundHandler } from '../src/middleware/notFound';
import { validateRequest } from '../src/middleware/validateRequest';
import { createApp } from '../src/app';
import { ApiError } from '../src/utils/ApiError';
import { flattenZodError, formatZodIssue } from '../src/utils/zodValidation';

function buildTestApp() {
  const app = express();
  app.use(express.json());

  const bodySchema = z.object({
    name: z.string().min(1),
    age: z.coerce.number().int().positive(),
  });

  app.post(
    '/echo',
    validateRequest({ body: bodySchema }),
    (req, res) => {
      res.status(200).json({ success: true, data: req.body });
    },
  );

  app.get('/boom', () => {
    throw new ApiError(418, 'TEAPOT', 'Short and stout');
  });

  app.get('/kaboom', () => {
    throw new Error('unexpected failure');
  });

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

describe('validateRequest middleware', () => {
  const app = buildTestApp();

  it('rejects invalid input with a consistent 400 error', async () => {
    const res = await request(app)
      .post('/echo')
      .send({ name: '', age: -5 });

    expect(res.status).toBe(400);
    expect(res.body).toEqual(
      expect.objectContaining({
        success: false,
        error: expect.objectContaining({ code: 'VALIDATION_ERROR' }),
      }),
    );
    expect(res.body.error.message).toBe('Request validation failed');
    expect(res.body.error.details).toEqual({
      formErrors: [],
      fieldErrors: {
        name: ['String must contain at least 1 character(s)'],
        age: ['Number must be greater than 0'],
      },
    });
  });

  it('accepts valid input with a safe integer age', async () => {
    const res = await request(app)
      .post('/echo')
      .send({ name: 'Ada', age: 36 });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      success: true,
      data: { name: 'Ada', age: 36 },
    });
  });

  it('returns the legacy coerced-number detail when age is missing', async () => {
    const res = await request(app).post('/echo').send({ name: 'Ada' });

    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual({
      formErrors: [],
      fieldErrors: { age: ['Expected number, received nan'] },
    });
  });

  it('rejects an unsafe integer age', async () => {
    const res = await request(app)
      .post('/echo')
      .send({ name: 'Ada', age: Number.MAX_SAFE_INTEGER + 1 });

    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual({
      formErrors: [],
      fieldErrors: {
        age: ['Too big: expected int to be <=9007199254740991'],
      },
    });
  });
});

describe('Zod validation message compatibility', () => {
  it('preserves existing validation wording without reflecting invalid enum values', () => {
    const invalidNumber = z.coerce.number().safeParse('not-a-number');
    const invalidInteger = z.coerce.number().int().safeParse(2.5);
    const invalidUrl = z.string().url().safeParse('not-a-url');
    const invalidEnum = z.object({ role: z.enum(['traveller', 'planner']) }).safeParse({ role: 'operator' });

    expect(invalidNumber.success).toBe(false);
    expect(invalidInteger.success).toBe(false);
    expect(invalidUrl.success).toBe(false);
    expect(invalidEnum.success).toBe(false);

    if (!invalidNumber.success) {
      expect(formatZodIssue(invalidNumber.error.issues[0]!, 'not-a-number')).toBe(
        'Expected number, received nan',
      );
    }
    if (!invalidInteger.success) {
      expect(formatZodIssue(invalidInteger.error.issues[0]!, 2.5)).toBe(
        'Expected integer, received float',
      );
    }
    if (!invalidUrl.success) {
      expect(formatZodIssue(invalidUrl.error.issues[0]!, 'not-a-url')).toBe('Invalid url');
    }
    if (!invalidEnum.success) {
      const expected = {
        formErrors: [],
        fieldErrors: { role: ['Invalid enum value'] },
      };
      expect(flattenZodError(invalidEnum.error, { role: 'operator' })).toEqual(expected);
      expect(JSON.stringify(expected)).not.toContain('operator');
      expect(flattenZodError(invalidEnum.error)).toEqual(expected);
    }
  });
});

describe('centralized error handling', () => {
  const app = buildTestApp();

  it('returns the ApiError status and consistent shape', async () => {
    const res = await request(app).get('/boom');

    expect(res.status).toBe(418);
    expect(res.body).toEqual({
      success: false,
      error: { code: 'TEAPOT', message: 'Short and stout' },
    });
  });

  it('hides internal details for unknown errors', async () => {
    const res = await request(app).get('/kaboom');

    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      success: false,
      error: { code: 'INTERNAL_ERROR', message: 'Internal server error' },
    });
    expect(JSON.stringify(res.body)).not.toMatch(/unexpected failure/);
  });

  it('returns 404 for unknown routes', async () => {
    const res = await request(app).get('/does-not-exist');

    expect(res.status).toBe(404);
    expect(res.body).toEqual(
      expect.objectContaining({
        success: false,
        error: expect.objectContaining({ code: 'NOT_FOUND' }),
      }),
    );
  });

  it('maps malformed JSON to a safe 400 response', async () => {
    const res = await request(createApp())
      .post('/api/health')
      .set('Content-Type', 'application/json')
      .send('{"password":"synthetic",');

    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      success: false,
      error: { code: 'BAD_REQUEST', message: 'Request body is invalid' },
    });
    expect(JSON.stringify(res.body)).not.toContain('synthetic');
  });

  it('maps oversized JSON to a safe 413 response', async () => {
    const res = await request(createApp())
      .post('/api/health')
      .set('Content-Type', 'application/json')
      .send({ value: 'x'.repeat(1_050_000) });

    expect(res.status).toBe(413);
    expect(res.body).toEqual({
      success: false,
      error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large' },
    });
  });

  it('bounds URL-encoded bodies and maps oversize errors safely', async () => {
    const res = await request(createApp())
      .post('/api/health')
      .set('Content-Type', 'application/x-www-form-urlencoded')
      .send(`value=${'x'.repeat(105_000)}`);

    expect(res.status).toBe(413);
    expect(res.body.error).toEqual({
      code: 'PAYLOAD_TOO_LARGE',
      message: 'Request body is too large',
    });
  });
});
