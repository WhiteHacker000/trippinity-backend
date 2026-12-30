import express, { type NextFunction, type Request, type Response } from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';

import {
  requireOnboardingStatus,
  requireProfileAccess,
  requireRole,
} from '../src/middleware/authorize';
import type { ResolvedProfile } from '../src/services/profileService';
import { errorHandler } from '../src/middleware/errorHandler';

const travellerIncomplete: ResolvedProfile = {
  userId: '7be6f18e-8d45-4d13-b8c0-a9434890827f',
  accountType: 'traveller',
  onboardingStatus: 'profile_incomplete',
};

const plannerIncomplete: ResolvedProfile = {
  ...travellerIncomplete,
  accountType: 'planner',
};

const travellerComplete: ResolvedProfile = {
  ...travellerIncomplete,
  onboardingStatus: 'complete',
};

const plannerComplete: ResolvedProfile = {
  ...plannerIncomplete,
  onboardingStatus: 'complete',
};

const roleless: ResolvedProfile = {
  ...travellerIncomplete,
  accountType: null,
  onboardingStatus: 'role_selection_required',
};

function attachProfile(profile: ResolvedProfile | undefined) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (profile) req.profile = profile;
    next();
  };
}

function buildApp(
  middleware: ReturnType<typeof requireRole>,
  profile?: ResolvedProfile,
) {
  const app = express();
  let downstreamCalls = 0;
  app.use(express.json());
  app.use(attachProfile(profile));
  app.post('/protected', middleware, (_req, res) => {
    downstreamCalls += 1;
    res.status(200).json({ success: true });
  });
  app.use(errorHandler);
  return { app, downstreamCalls: () => downstreamCalls };
}

async function post(app: express.Application, body: Record<string, unknown> = {}) {
  return request(app).post('/protected').send(body);
}

describe('role authorization middleware', () => {
  it('allows a traveller when traveller is required', async () => {
    const { app, downstreamCalls } = buildApp(requireRole('traveller'), travellerIncomplete);
    const response = await post(app);

    expect(response.status).toBe(200);
    expect(downstreamCalls()).toBe(1);
  });

  it('allows a planner when planner is required', async () => {
    const { app, downstreamCalls } = buildApp(requireRole('planner'), plannerIncomplete);
    const response = await post(app);

    expect(response.status).toBe(200);
    expect(downstreamCalls()).toBe(1);
  });

  it.each([
    ['traveller', 'planner', travellerIncomplete],
    ['planner', 'traveller', plannerIncomplete],
  ] as const)('%s is rejected when %s is required', async (_actual, required, profile) => {
    const { app, downstreamCalls } = buildApp(requireRole(required), profile);
    const response = await post(app);

    expect(response.status).toBe(403);
    expect(response.body).toEqual({
      success: false,
      error: { code: 'FORBIDDEN', message: 'Access is not permitted' },
    });
    expect(JSON.stringify(response.body)).not.toContain(profile.userId);
    expect(downstreamCalls()).toBe(0);
  });

  it.each(['traveller', 'planner'] as const)(
    'rejects a null account type when %s is required',
    async (required) => {
      const { app, downstreamCalls } = buildApp(requireRole(required), roleless);
      const response = await post(app);

      expect(response.status).toBe(403);
      expect(downstreamCalls()).toBe(0);
    },
  );

  it('allows either of multiple specified roles', async () => {
    const authorize = requireRole('traveller', 'planner');
    const travellerResponse = await post(buildApp(authorize, travellerIncomplete).app);
    const plannerResponse = await post(buildApp(authorize, plannerIncomplete).app);

    expect(travellerResponse.status).toBe(200);
    expect(plannerResponse.status).toBe(200);
  });

  it('returns 401 when profile context is missing', async () => {
    const { app, downstreamCalls } = buildApp(requireRole('traveller'));
    const response = await post(app);

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHORIZED');
    expect(downstreamCalls()).toBe(0);
  });
});

describe('onboarding authorization middleware', () => {
  it.each([
    ['role_selection_required', roleless],
    ['profile_incomplete', travellerIncomplete],
    ['complete', plannerComplete],
  ] as const)('allows the explicitly required %s status', async (status, profile) => {
    const { app, downstreamCalls } = buildApp(requireOnboardingStatus(status), profile);
    const response = await post(app);

    expect(response.status).toBe(200);
    expect(downstreamCalls()).toBe(1);
  });

  it('rejects an incorrect onboarding status', async () => {
    const { app, downstreamCalls } = buildApp(
      requireOnboardingStatus('complete'),
      travellerIncomplete,
    );
    const response = await post(app);

    expect(response.status).toBe(403);
    expect(response.body.error).toEqual({
      code: 'FORBIDDEN',
      message: 'Access is not permitted',
    });
    expect(downstreamCalls()).toBe(0);
  });

  it('returns 401 when profile context is missing', async () => {
    const { app, downstreamCalls } = buildApp(requireOnboardingStatus('complete'));
    const response = await post(app);

    expect(response.status).toBe(401);
    expect(downstreamCalls()).toBe(0);
  });
});

describe('combined profile authorization', () => {
  it.each([
    ['traveller', 'complete', travellerComplete],
    ['planner', 'complete', plannerComplete],
    ['traveller', 'profile_incomplete', travellerIncomplete],
    ['planner', 'profile_incomplete', plannerIncomplete],
  ] as const)('allows matching %s + %s requirements', async (accountType, status, profile) => {
    const { app, downstreamCalls } = buildApp(
      requireProfileAccess({ accountTypes: [accountType], onboardingStatuses: [status] }),
      profile,
    );
    const response = await post(app);

    expect(response.status).toBe(200);
    expect(downstreamCalls()).toBe(1);
  });

  it.each([
    ['correct role, wrong status', travellerIncomplete],
    ['wrong role, correct status', plannerComplete],
    ['wrong role and status', plannerIncomplete],
  ] as const)('rejects %s', async (_caseName, profile) => {
    const { app, downstreamCalls } = buildApp(
      requireProfileAccess({ accountTypes: ['traveller'], onboardingStatuses: ['complete'] }),
      profile,
    );
    const response = await post(app);

    expect(response.status).toBe(403);
    expect(response.body.error.message).toBe('Access is not permitted');
    expect(downstreamCalls()).toBe(0);
  });

  it.each([
    ['roleless', roleless],
    ['traveller incomplete', travellerIncomplete],
    ['planner incomplete', plannerIncomplete],
    ['traveller complete', travellerComplete],
    ['planner complete', plannerComplete],
  ] as const)('rejects every profile when accountTypes is empty (%s)', async (_label, profile) => {
    const { app, downstreamCalls } = buildApp(
      requireProfileAccess({ accountTypes: [] }),
      profile,
    );
    const response = await post(app);

    expect(response.status).toBe(403);
    expect(downstreamCalls()).toBe(0);
  });

  it.each([
    ['roleless', roleless],
    ['traveller incomplete', travellerIncomplete],
    ['planner incomplete', plannerIncomplete],
    ['traveller complete', travellerComplete],
    ['planner complete', plannerComplete],
  ] as const)('rejects every profile when onboardingStatuses is empty (%s)', async (_label, profile) => {
    const { app, downstreamCalls } = buildApp(
      requireProfileAccess({ onboardingStatuses: [] }),
      profile,
    );
    const response = await post(app);

    expect(response.status).toBe(403);
    expect(downstreamCalls()).toBe(0);
  });

  it('rejects an empty accountTypes array even when onboarding status matches', async () => {
    const { app, downstreamCalls } = buildApp(
      requireProfileAccess({ accountTypes: [], onboardingStatuses: ['complete'] }),
      travellerComplete,
    );
    const response = await post(app);

    expect(response.status).toBe(403);
    expect(downstreamCalls()).toBe(0);
  });

  it('rejects an empty onboardingStatuses array even when account type matches', async () => {
    const { app, downstreamCalls } = buildApp(
      requireProfileAccess({ accountTypes: ['traveller'], onboardingStatuses: [] }),
      travellerComplete,
    );
    const response = await post(app);

    expect(response.status).toBe(403);
    expect(downstreamCalls()).toBe(0);
  });

  it('does not let frontend-supplied role fields influence authorization', async () => {
    const { app, downstreamCalls } = buildApp(requireRole('planner'), travellerIncomplete);
    const response = await post(app, { accountType: 'planner', role: 'planner' });

    expect(response.status).toBe(403);
    expect(downstreamCalls()).toBe(0);
  });

  it('returns a safe 401 when combined authorization lacks profile context', async () => {
    const { app, downstreamCalls } = buildApp(
      requireProfileAccess({ accountTypes: ['planner'], onboardingStatuses: ['complete'] }),
    );
    const response = await post(app);

    expect(response.status).toBe(401);
    expect(response.body).toEqual({
      success: false,
      error: { code: 'UNAUTHORIZED', message: 'Authenticated profile is required' },
    });
    expect(downstreamCalls()).toBe(0);
  });

  it('requires at least one authorization condition at construction time', () => {
    expect(() => requireProfileAccess({})).toThrow(TypeError);
  });
});
