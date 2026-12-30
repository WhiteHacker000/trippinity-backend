import { createServer, type Server } from 'node:http';
import { createConnection } from 'node:net';

import express, { type RequestHandler } from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createApp } from '../src/app';
import { requireOnboardingStatus, requireRole } from '../src/middleware/authorize';
import { profileProtectedRoute } from '../src/routes/protectedRoute';
import type { ResolvedProfile } from '../src/services/profileService';
import { getProfileForUser } from '../src/services/profileService';
import type { VerifiedIdentity } from '../src/services/jwtVerifier';
import { verifyAccessToken } from '../src/services/jwtVerifier';
import { errorHandler } from '../src/middleware/errorHandler';
import { ApiError } from '../src/utils/ApiError';

vi.mock('../src/services/jwtVerifier', () => ({
  verifyAccessToken: vi.fn(),
}));

vi.mock('../src/services/profileService', () => ({
  getProfileForUser: vi.fn(),
}));

const userId = '7be6f18e-8d45-4d13-b8c0-a9434890827f';
const accessToken = 'verified.test.access-token';

const identity: VerifiedIdentity = {
  userId,
  issuer: 'http://127.0.0.1:54321/auth/v1',
  audience: 'authenticated',
  expiresAt: 1_900_000_000,
};

const profileStates: readonly [string, ResolvedProfile][] = [
  ['roleless', { userId, accountType: null, onboardingStatus: 'role_selection_required' }],
  ['traveller onboarding', { userId, accountType: 'traveller', onboardingStatus: 'profile_incomplete' }],
  ['planner onboarding', { userId, accountType: 'planner', onboardingStatus: 'profile_incomplete' }],
  ['completed traveller', { userId, accountType: 'traveller', onboardingStatus: 'complete' }],
  ['completed planner', { userId, accountType: 'planner', onboardingStatus: 'complete' }],
];

const verifierMock = vi.mocked(verifyAccessToken);
const profileServiceMock = vi.mocked(getProfileForUser);

function setSuccessfulDependencies(
  events: string[],
  profile: ResolvedProfile,
): void {
  verifierMock.mockImplementation(async (token) => {
    events.push('authenticate');
    expect(token).toBe(accessToken);
    return identity;
  });
  profileServiceMock.mockImplementation(async (resolvedUserId, token) => {
    events.push('resolveProfile');
    expect(resolvedUserId).toBe(userId);
    expect(token).toBe(accessToken);
    return profile;
  });
}

function observeAuthorization(
  middleware: RequestHandler,
  events: string[],
): RequestHandler {
  return (req, res, next) => {
    events.push('authorize');
    middleware(req, res, next);
  };
}

function buildPipelineApp(
  events: string[],
  authorizationMiddleware: RequestHandler[] = [],
) {
  const app = express();
  let controllerCalls = 0;
  const controller: RequestHandler = (_req, res) => {
    events.push('controller');
    controllerCalls += 1;
    res.status(200).json({ success: true });
  };

  app.get('/protected', ...profileProtectedRoute(controller, ...authorizationMiddleware));
  app.use(errorHandler);
  return { app, controllerCalls: () => controllerCalls };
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
          `GET /protected HTTP/1.1\r\nHost: 127.0.0.1:${address.port}\r\n${authorizationLines}\r\nConnection: close\r\n\r\n`,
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

describe('protected route middleware composition', () => {
  beforeEach(() => {
    verifierMock.mockReset();
    profileServiceMock.mockReset();
  });

  it('runs authentication, profile resolution, authorization and controller in order', async () => {
    const events: string[] = [];
    setSuccessfulDependencies(events, profileStates[3]![1]);
    const role = observeAuthorization(requireRole('traveller'), events);
    const onboarding = observeAuthorization(requireOnboardingStatus('complete'), events);
    const { app, controllerCalls } = buildPipelineApp(events, [role, onboarding]);

    const response = await request(app)
      .get('/protected')
      .set('Authorization', `Bearer ${accessToken}`);

    expect(response.status).toBe(200);
    expect(events).toEqual([
      'authenticate',
      'resolveProfile',
      'authorize',
      'authorize',
      'controller',
    ]);
    expect(controllerCalls()).toBe(1);
  });

  it('does not resolve a profile or call downstream handlers without authentication', async () => {
    const events: string[] = [];
    const { app, controllerCalls } = buildPipelineApp(events, [
      observeAuthorization(requireRole('traveller'), events),
    ]);

    const response = await request(app).get('/protected');

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHORIZED');
    expect(verifierMock).not.toHaveBeenCalled();
    expect(profileServiceMock).not.toHaveBeenCalled();
    expect(events).toEqual([]);
    expect(controllerCalls()).toBe(0);
  });

  it.each([
    ['invalid token', new ApiError(401, 'INVALID_TOKEN', 'Access token is invalid')],
    ['expired token', new ApiError(401, 'TOKEN_EXPIRED', 'Access token has expired')],
  ])('stops the pipeline after an %s', async (_label, error) => {
    const events: string[] = [];
    verifierMock.mockImplementationOnce(async () => {
      events.push('authenticate');
      throw error;
    });
    const { app, controllerCalls } = buildPipelineApp(events, [
      observeAuthorization(requireRole('traveller'), events),
    ]);

    const response = await request(app)
      .get('/protected')
      .set('Authorization', `Bearer ${accessToken}`);

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe(error.code);
    expect(events).toEqual(['authenticate']);
    expect(profileServiceMock).not.toHaveBeenCalled();
    expect(controllerCalls()).toBe(0);
  });

  it('preserves JWKS infrastructure errors as safe 503 responses', async () => {
    const events: string[] = [];
    verifierMock.mockRejectedValueOnce(
      new ApiError(503, 'JWKS_UNAVAILABLE', 'Token verification is temporarily unavailable'),
    );
    const { app, controllerCalls } = buildPipelineApp(events, [
      observeAuthorization(requireRole('traveller'), events),
    ]);

    const response = await request(app)
      .get('/protected')
      .set('Authorization', `Bearer ${accessToken}`);

    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe('JWKS_UNAVAILABLE');
    expect(profileServiceMock).not.toHaveBeenCalled();
    expect(controllerCalls()).toBe(0);
  });

  it('rejects duplicate Authorization headers before profile lookup', async () => {
    const events: string[] = [];
    const { app, controllerCalls } = buildPipelineApp(events, [
      observeAuthorization(requireRole('traveller'), events),
    ]);
    const rawResponse = await sendRawRequest(
      app,
      `Authorization: Bearer ${accessToken}\r\naUtHoRiZaTiOn: Bearer ${accessToken}`,
    );
    const statusCode = Number(/^HTTP\/1\.1 (\d{3})/u.exec(rawResponse)?.[1]);

    expect(statusCode).toBe(401);
    expect(verifierMock).not.toHaveBeenCalled();
    expect(profileServiceMock).not.toHaveBeenCalled();
    expect(events).toEqual([]);
    expect(controllerCalls()).toBe(0);
  });

  it('stops before authorization and controller when profile resolution returns no profile', async () => {
    const events: string[] = [];
    verifierMock.mockImplementationOnce(async () => {
      events.push('authenticate');
      return identity;
    });
    profileServiceMock.mockImplementationOnce(async () => {
      events.push('resolveProfile');
      throw ApiError.notFound('Application profile was not found');
    });
    const { app, controllerCalls } = buildPipelineApp(events, [
      observeAuthorization(requireRole('traveller'), events),
    ]);

    const response = await request(app)
      .get('/protected')
      .set('Authorization', `Bearer ${accessToken}`);

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
    expect(events).toEqual(['authenticate', 'resolveProfile']);
    expect(controllerCalls()).toBe(0);
  });

  it('stops before authorization and controller when profile service fails', async () => {
    const events: string[] = [];
    verifierMock.mockImplementationOnce(async () => {
      events.push('authenticate');
      return identity;
    });
    profileServiceMock.mockImplementationOnce(async () => {
      events.push('resolveProfile');
      throw new ApiError(503, 'PROFILE_SERVICE_UNAVAILABLE', 'Profile information is temporarily unavailable');
    });
    const { app, controllerCalls } = buildPipelineApp(events, [
      observeAuthorization(requireRole('traveller'), events),
    ]);

    const response = await request(app)
      .get('/protected')
      .set('Authorization', `Bearer ${accessToken}`);

    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe('PROFILE_SERVICE_UNAVAILABLE');
    expect(events).toEqual(['authenticate', 'resolveProfile']);
    expect(controllerCalls()).toBe(0);
  });

  it('stops before controller when role authorization fails', async () => {
    const events: string[] = [];
    setSuccessfulDependencies(events, profileStates[4]![1]);
    const { app, controllerCalls } = buildPipelineApp(events, [
      observeAuthorization(requireRole('traveller'), events),
    ]);

    const response = await request(app)
      .get('/protected')
      .set('Authorization', `Bearer ${accessToken}`);

    expect(response.status).toBe(403);
    expect(response.body.error).toEqual({ code: 'FORBIDDEN', message: 'Access is not permitted' });
    expect(events).toEqual(['authenticate', 'resolveProfile', 'authorize']);
    expect(controllerCalls()).toBe(0);
  });

  it('stops before controller when onboarding authorization fails', async () => {
    const events: string[] = [];
    setSuccessfulDependencies(events, profileStates[1]![1]);
    const { app, controllerCalls } = buildPipelineApp(events, [
      observeAuthorization(requireOnboardingStatus('complete'), events),
    ]);

    const response = await request(app)
      .get('/protected')
      .set('Authorization', `Bearer ${accessToken}`);

    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('FORBIDDEN');
    expect(events).toEqual(['authenticate', 'resolveProfile', 'authorize']);
    expect(controllerCalls()).toBe(0);
  });

  const policyCases: {
    label: string;
    profile: ResolvedProfile;
    policies: RequestHandler[];
  }[] = [
    {
      label: 'completed traveller',
      profile: profileStates[3]![1],
      policies: [requireRole('traveller'), requireOnboardingStatus('complete')],
    },
    {
      label: 'completed planner',
      profile: profileStates[4]![1],
      policies: [requireRole('planner'), requireOnboardingStatus('complete')],
    },
    {
      label: 'traveller onboarding',
      profile: profileStates[1]![1],
      policies: [requireRole('traveller'), requireOnboardingStatus('profile_incomplete')],
    },
    {
      label: 'planner onboarding',
      profile: profileStates[2]![1],
      policies: [requireRole('planner'), requireOnboardingStatus('profile_incomplete')],
    },
    // Phase 2.4's database invariant makes role_selection_required imply a null account type.
    {
      label: 'role selection',
      profile: profileStates[0]![1],
      policies: [requireOnboardingStatus('role_selection_required')],
    },
  ];

  it.each(policyCases)('supports the future $label policy in a focused route', async ({ profile, policies }) => {
    const events: string[] = [];
    setSuccessfulDependencies(events, profile);
    const observedPolicies = policies.map((policy) => observeAuthorization(policy, events));
    const { app, controllerCalls } = buildPipelineApp(events, observedPolicies);

    const response = await request(app)
      .get('/protected')
      .set('Authorization', `Bearer ${accessToken}`);

    expect(response.status).toBe(200);
    expect(events.at(-1)).toBe('controller');
    expect(controllerCalls()).toBe(1);
  });
});

describe('GET /api/v1/me', () => {
  beforeEach(() => {
    verifierMock.mockReset();
    profileServiceMock.mockReset();
  });

  it.each(profileStates)('returns only the resolved %s profile', async (_label, profile) => {
    verifierMock.mockResolvedValue(identity);
    profileServiceMock.mockResolvedValue(profile);

    const response = await request(createApp())
      .get('/api/v1/me?userId=00000000-0000-0000-0000-000000000000')
      .set('Authorization', `Bearer ${accessToken}`);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      success: true,
      data: {
        profile: {
          userId: profile.userId,
          accountType: profile.accountType,
          onboardingStatus: profile.onboardingStatus,
        },
      },
    });
    expect(profileServiceMock).toHaveBeenCalledOnce();
    expect(profileServiceMock).toHaveBeenCalledWith(userId, accessToken);
    expect(JSON.stringify(response.body)).not.toContain(accessToken);
    expect(response.body.data.profile).not.toHaveProperty('issuer');
    expect(response.body.data.profile).not.toHaveProperty('expiresAt');
  });
});
