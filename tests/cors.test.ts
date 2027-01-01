import { describe, expect, it } from 'vitest';
import request from 'supertest';

import { app } from '../src/app';
import { env } from '../src/config/env';

describe('CORS policy', () => {
  it('allows configured frontend origins', async () => {
    const allowedOrigin = env.FRONTEND_ORIGINS[0] as string;

    const res = await request(app)
      .get('/api/health')
      .set('Origin', allowedOrigin);

    expect(res.status).toBe(200);
    expect(res.headers['access-control-allow-origin']).toBe(allowedOrigin);
    expect(res.headers['access-control-allow-credentials']).toBeUndefined();
  });

  it('rejects unknown browser origins', async () => {
    const res = await request(app)
      .get('/api/health')
      .set('Origin', 'https://evil.example.com');

    expect(res.status).toBe(403);
    expect(res.body).toEqual(
      expect.objectContaining({
        success: false,
        error: expect.objectContaining({
          code: 'CORS_NOT_ALLOWED',
          message: 'Origin is not allowed',
        }),
      }),
    );
    expect(JSON.stringify(res.body)).not.toContain('evil.example.com');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('handles OPTIONS preflight requests for allowed origins', async () => {
    const allowedOrigin = env.FRONTEND_ORIGINS[0] as string;

    const res = await request(app)
      .options('/api/health')
      .set('Origin', allowedOrigin)
      .set('Access-Control-Request-Method', 'GET');

    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe(allowedOrigin);
    expect(res.headers['access-control-allow-methods']).toMatch(/GET/);
  });

  it('allows non-browser requests without an Origin header', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
  });
});
