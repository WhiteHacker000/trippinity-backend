import { describe, expect, it } from 'vitest';
import request from 'supertest';

import { app } from '../src/app';

describe('GET /api/health', () => {
  it('returns HTTP 200', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['strict-transport-security']).toBeUndefined();
  });

  it('follows the expected JSON structure', async () => {
    const res = await request(app).get('/api/health');

    expect(res.body).toEqual(
      expect.objectContaining({
        success: true,
        message: 'Trippnity API is running',
      }),
    );

    expect(res.body.data).toEqual(
      expect.objectContaining({
        status: 'healthy',
        environment: 'test',
      }),
    );

    expect(typeof res.body.data.uptime).toBe('number');
    expect(res.body.data.uptime).toBeGreaterThanOrEqual(0);
    expect(typeof res.body.data.timestamp).toBe('string');
    expect(Number.isNaN(Date.parse(res.body.data.timestamp))).toBe(false);

    // Must not leak secrets or environment internals.
    expect(JSON.stringify(res.body)).not.toMatch(/secret|password|token/i);
  });
});

describe('unknown routes', () => {
  it('returns HTTP 404 with a consistent error body', async () => {
    const res = await request(app).get('/api/does-not-exist');

    expect(res.status).toBe(404);
    expect(res.body).toEqual(
      expect.objectContaining({
        success: false,
        error: expect.objectContaining({ code: 'NOT_FOUND' }),
      }),
    );
  });
});
