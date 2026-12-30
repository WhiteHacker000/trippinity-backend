import { createServer, type Server } from 'node:http';
import { createConnection } from 'node:net';

import express, { type NextFunction, type Request, type Response } from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { resolveProfile } from '../src/middleware/resolveProfile';
import type { ResolvedProfile } from '../src/services/profileService';
import { getProfileForUser } from '../src/services/profileService';
import type { VerifiedIdentity } from '../src/services/jwtVerifier';
import { errorHandler } from '../src/middleware/errorHandler';
import { ApiError } from '../src/utils/ApiError';

vi.mock('../src/services/profileService', () => ({
  getProfileForUser: vi.fn(),
}));

const identity: VerifiedIdentity = {
  userId: '7be6f18e-8d45-4d13-b8c0-a9434890827f',
  issuer: 'http://127.0.0.1:54321/auth/v1',
  audience: 'authenticated',
  expiresAt: 1_900_000_000,
};

const profile: ResolvedProfile = {
  userId: identity.userId,
  accountType: 'planner',
  onboardingStatus: 'profile_incomplete',
};

const accessToken = 'original.user.jwt';
const profileServiceMock = vi.mocked(getProfileForUser);

function attachVerifiedIdentity(req: Request, _res: Response, next: NextFunction): void {
  req.auth = identity;
  next();
}

function buildApp(options: { attachAuth?: boolean } = {}) {
  const app = express();
  let downstreamCalls = 0;
  if (options.attachAuth !== false) app.use(attachVerifiedIdentity);
  app.get('/profile', resolveProfile, (req, res) => {
    downstreamCalls += 1;
    res.status(200).json({ profile: req.profile });
  });
  app.use(errorHandler);
  return { app, downstreamCalls: () => downstreamCalls };
}

async function sendRawRequest(app: express.Application, authorizationLines: string): Promise<string> {
  const server: Server = createServer(app);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Test HTTP server did not bind');

  try {
    return await new Promise<string>((resolve, reject) => {
      const chunks: Buffer[] = [];
      const socket = createConnection({ host: '127.0.0.1', port: address.port });
      socket.once('connect', () => {
        socket.write(
          `GET /profile HTTP/1.1\r\nHost: 127.0.0.1:${address.port}\r\n${authorizationLines}\r\nConnection: close\r\n\r\n`,
        );
      });
      socket.on('data', (chunk: Buffer) => chunks.push(chunk));
      socket.once('error', reject);
      socket.once('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    });
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
}

describe('resolveProfile middleware', () => {
  beforeEach(() => {
    profileServiceMock.mockReset();
  });

  it('requires authenticate middleware to have attached a verified identity', async () => {
    const { app, downstreamCalls } = buildApp({ attachAuth: false });
    const response = await request(app)
      .get('/profile')
      .set('Authorization', `Bearer ${accessToken}`);

    expect(response.status).toBe(401);
    expect(profileServiceMock).not.toHaveBeenCalled();
    expect(downstreamCalls()).toBe(0);
  });

  it('requires the original Authorization header after authentication', async () => {
    const { app, downstreamCalls } = buildApp();
    const response = await request(app).get('/profile');

    expect(response.status).toBe(401);
    expect(profileServiceMock).not.toHaveBeenCalled();
    expect(downstreamCalls()).toBe(0);
  });

  it('attaches the resolved profile and advances exactly once after success', async () => {
    const { app, downstreamCalls } = buildApp();
    profileServiceMock.mockResolvedValue(profile);
    const response = await request(app)
      .get('/profile')
      .set('Authorization', `Bearer ${accessToken}`);

    expect(response.status).toBe(200);
    expect(response.body.profile).toEqual(profile);
    expect(profileServiceMock).toHaveBeenCalledOnce();
    expect(profileServiceMock).toHaveBeenCalledWith(identity.userId, accessToken);
    expect(downstreamCalls()).toBe(1);
  });

  it('attaches a valid roleless profile at role selection', async () => {
    const { app, downstreamCalls } = buildApp();
    const rolelessProfile: ResolvedProfile = {
      userId: identity.userId,
      accountType: null,
      onboardingStatus: 'role_selection_required',
    };
    profileServiceMock.mockResolvedValue(rolelessProfile);
    const response = await request(app)
      .get('/profile')
      .set('Authorization', `Bearer ${accessToken}`);

    expect(response.status).toBe(200);
    expect(response.body.profile).toEqual(rolelessProfile);
    expect(profileServiceMock).toHaveBeenCalledWith(identity.userId, accessToken);
    expect(downstreamCalls()).toBe(1);
  });

  it.each(['Bearer', 'Bearer malformed token', 'Bearer\ttoken'])(
    'rejects malformed Bearer credentials %j before profile lookup',
    async (authorization) => {
      const { app, downstreamCalls } = buildApp();
      const response = await request(app).get('/profile').set('Authorization', authorization);

      expect(response.status).toBe(401);
      expect(profileServiceMock).not.toHaveBeenCalled();
      expect(downstreamCalls()).toBe(0);
    },
  );

  it('rejects unsupported authorization schemes before profile lookup', async () => {
    const { app, downstreamCalls } = buildApp();
    const response = await request(app)
      .get('/profile')
      .set('Authorization', 'Basic dXNlcjpwYXNz');

    expect(response.status).toBe(401);
    expect(profileServiceMock).not.toHaveBeenCalled();
    expect(downstreamCalls()).toBe(0);
  });

  it.each([
    [
      'same-cased duplicates',
      'Authorization: Bearer original.user.jwt\r\nAuthorization: Bearer original.user.jwt',
    ],
    [
      'mixed-case duplicates',
      'Authorization: Bearer original.user.jwt\r\naUtHoRiZaTiOn: Bearer original.user.jwt',
    ],
  ])('rejects %s from raw HTTP before profile lookup', async (_label, authorizationLines) => {
    const { app, downstreamCalls } = buildApp();
    const rawResponse = await sendRawRequest(app, authorizationLines);
    const statusCode = Number(/^HTTP\/1\.1 (\d{3})/u.exec(rawResponse)?.[1]);
    const responseBody = rawResponse.split('\r\n\r\n', 2)[1];

    expect(statusCode).toBe(401);
    expect(JSON.parse(responseBody ?? '{}').error.code).toBe('UNAUTHORIZED');
    expect(profileServiceMock).not.toHaveBeenCalled();
    expect(downstreamCalls()).toBe(0);
  });

  it('forwards profile not found without calling downstream middleware', async () => {
    const { app, downstreamCalls } = buildApp();
    profileServiceMock.mockRejectedValue(ApiError.notFound('Application profile was not found'));
    const response = await request(app)
      .get('/profile')
      .set('Authorization', `Bearer ${accessToken}`);

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
    expect(downstreamCalls()).toBe(0);
  });

  it('forwards unexpected service failures to centralized safe error handling', async () => {
    const { app, downstreamCalls } = buildApp();
    profileServiceMock.mockRejectedValue(new Error('internal profile service detail'));
    const response = await request(app)
      .get('/profile')
      .set('Authorization', `Bearer ${accessToken}`);

    expect(response.status).toBe(500);
    expect(response.body).toEqual({
      success: false,
      error: { code: 'INTERNAL_ERROR', message: 'Internal server error' },
    });
    expect(JSON.stringify(response.body)).not.toContain(accessToken);
    expect(JSON.stringify(response.body)).not.toContain('internal profile service detail');
    expect(downstreamCalls()).toBe(0);
  });
});
