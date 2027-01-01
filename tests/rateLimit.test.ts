import express from 'express';
import { MemoryStore } from 'express-rate-limit';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { createApp } from '../src/app';
import {
  createAuthenticatedUserRateLimiter,
  createRateLimiter,
  requestIpKey,
} from '../src/middleware/rateLimit';
import { errorHandler } from '../src/middleware/errorHandler';

function buildLimitedApp() {
  const app = express();
  app.use(createRateLimiter({
    limit: 2,
    windowMs: 60_000,
    store: new MemoryStore(),
    keyGenerator: requestIpKey,
  }));
  app.get('/limited', (_req, res) => res.status(200).json({ success: true }));
  app.use(errorHandler);
  return app;
}

describe('API rate limiting', () => {
  it('allows requests below the policy limit and then returns safe 429 responses with standard headers', async () => {
    const app = buildLimitedApp();
    const first = await request(app).get('/limited');
    const second = await request(app).get('/limited');
    const third = await request(app).get('/limited');

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(third.status).toBe(429);
    expect(third.body).toEqual({
      success: false,
      error: { code: 'RATE_LIMIT_EXCEEDED', message: 'Too many requests' },
    });
    expect(third.headers['ratelimit-limit']).toBe('2');
    expect(third.headers['ratelimit-policy']).toBe('2;w=60');
    expect(third.headers['ratelimit-remaining']).toBe('0');
    expect(Number(third.headers['ratelimit-reset'])).toBeGreaterThan(0);
    expect(Number(third.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('does not trust forwarded headers as the general client identity', async () => {
    const app = buildLimitedApp();
    await request(app).get('/limited').set('X-Forwarded-For', '198.51.100.10');
    await request(app).get('/limited').set('X-Forwarded-For', '198.51.100.11');
    const third = await request(app).get('/limited').set('X-Forwarded-For', '198.51.100.12');

    expect(third.status).toBe(429);
  });

  it('uses verified user identity for the expensive profile policy', async () => {
    const app = express();
    const limiter = createAuthenticatedUserRateLimiter(new MemoryStore());
    app.use((req, _res, next) => {
      req.auth = { userId: '8b4c6f71-e1b2-4f84-9949-89973821aa01', issuer: 'test', audience: 'authenticated', expiresAt: 1 };
      next();
    });
    app.use(limiter);
    app.get('/profile', (_req, res) => res.status(200).end());
    app.use(errorHandler);

    let response = await request(app).get('/profile').set('X-User-Id', 'attacker-choice');
    expect(response.status).toBe(200);
    for (let index = 1; index < 60; index += 1) {
      response = await request(app).get('/profile').set('X-User-Id', `rotated-${index}`);
    }
    expect(response.status).toBe(200);
    response = await request(app).get('/profile').set('X-User-Id', 'another-identity');
    expect(response.status).toBe(429);
  });

  it('leaves health requests outside the general API quota', async () => {
    const store = new MemoryStore();
    const app = createApp({
      apiRateLimitStore: store,
    });

    const health = await request(app).get('/api/health');
    expect(health.status).toBe(200);
    expect(store.current.size).toBe(0);
    expect(app.get('trust proxy')).toBe(false);
  });
});
