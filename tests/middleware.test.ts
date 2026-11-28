import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { errorHandler } from '../src/middleware/errorHandler';
import { notFoundHandler } from '../src/middleware/notFound';
import { validateRequest } from '../src/middleware/validateRequest';
import { ApiError } from '../src/utils/ApiError';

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
    expect(res.body.error.details).toBeDefined();
  });

  it('accepts valid input', async () => {
    const res = await request(app)
      .post('/echo')
      .send({ name: 'Ada', age: 36 });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      success: true,
      data: { name: 'Ada', age: 36 },
    });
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
});