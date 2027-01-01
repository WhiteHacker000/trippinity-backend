import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { app } from '../src/app';

describe('server-controlled request IDs', () => {
  it('returns a generated UUID and ignores a client-provided value', async () => {
    const response = await request(app)
      .get('/api/health')
      .set('X-Request-Id', 'client-controlled-id');

    expect(response.status).toBe(200);
    expect(response.headers['x-request-id']).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    expect(response.headers['x-request-id']).not.toBe('client-controlled-id');
  });

  it('generates a unique request ID for each request', async () => {
    const [first, second] = await Promise.all([
      request(app).get('/api/health'),
      request(app).get('/api/health'),
    ]);

    expect(first.headers['x-request-id']).not.toBe(second.headers['x-request-id']);
  });

  it('returns the request ID on error responses too', async () => {
    const response = await request(app).get('/api/no-such-route?access_token=synthetic');

    expect(response.status).toBe(404);
    expect(response.headers['x-request-id']).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
    expect(JSON.stringify(response.body)).not.toContain('synthetic');
  });
});
