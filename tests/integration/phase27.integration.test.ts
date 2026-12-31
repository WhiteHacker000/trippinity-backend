import { randomBytes, randomUUID } from 'node:crypto';
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:http';

import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';

import { createApp } from '../../src/app';
import { createJwtVerifier } from '../../src/services/jwtVerifier';
import type { OnboardingStatus, ResolvedProfile } from '../../src/services/profileService';
import { buildChildEnvironment } from './childEnvironment';
import { startChildWithReadiness, stopChild } from './childLifecycle';
import { fetchLocalSupabase } from './localSupabaseFetch';

const supabaseUrl = 'http://127.0.0.1:54321';
const issuer = `${supabaseUrl}/auth/v1`;
const jwksUrl = `${issuer}/.well-known/jwks.json`;
const audience = 'authenticated';
const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY;

interface TestUser {
  readonly id: string;
  readonly accessToken: string;
  readonly profile: ResolvedProfile;
}

interface AuthSignupResponse {
  access_token?: unknown;
  user?: { id?: unknown };
}

const createdUsers: TestUser[] = [];
let app: ReturnType<typeof createApp>;

function requirePublishableKey(): string {
  if (!publishableKey) throw new Error('Local publishable key was not configured');
  return publishableKey;
}

function authHeaders(token?: string): Record<string, string> {
  return {
    apikey: requirePublishableKey(),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    'Content-Type': 'application/json',
  };
}

async function requireOk(response: Response, operation: string): Promise<void> {
  if (!response.ok) throw new Error(`${operation} failed with HTTP ${response.status}`);
}

async function createAuthUser(): Promise<{ id: string; accessToken: string }> {
  const password = randomBytes(24).toString('base64url');
  const email = `phase27-${randomUUID()}@example.invalid`;
  const response = await fetchLocalSupabase(`${supabaseUrl}/auth/v1/signup`, {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ email, password }),
    signal: AbortSignal.timeout(10_000),
  });
  await requireOk(response, 'Local Auth signup');
  const result = await response.json() as AuthSignupResponse;
  if (typeof result.access_token !== 'string' || typeof result.user?.id !== 'string') {
    throw new Error('Local Auth did not return a confirmed test user and access token');
  }
  return { id: result.user.id, accessToken: result.access_token };
}

async function postgrest(
  path: string,
  token: string,
  init: RequestInit = {},
): Promise<Response> {
  return fetchLocalSupabase(new URL(path, `${supabaseUrl}/`), {
    ...init,
    headers: {
      ...authHeaders(token),
      Prefer: 'return=minimal',
      ...init.headers,
    },
    signal: AbortSignal.timeout(10_000),
  });
}

async function chooseRole(token: string, role: 'traveller' | 'planner'): Promise<void> {
  const response = await postgrest('/rest/v1/rpc/select_account_type', token, {
    method: 'POST',
    body: JSON.stringify({ p_account_type: role }),
  });
  await requireOk(response, `User-scoped ${role} role selection`);
}

async function updateOwnProfile(userId: string, token: string): Promise<void> {
  const response = await postgrest(`/rest/v1/profiles?user_id=eq.${userId}`, token, {
    method: 'PATCH',
    body: JSON.stringify({ full_name: 'Phase Test User', phone: '9876543210' }),
  });
  await requireOk(response, 'User-scoped profile update');
}

async function completeTravellerOnboarding(userId: string, token: string): Promise<void> {
  const response = await postgrest(`/rest/v1/traveller_profiles?user_id=eq.${userId}`, token, {
    method: 'PATCH',
    body: JSON.stringify({
      city: 'Bengaluru',
      state: 'Karnataka',
      travel_interests: ['Adventure'],
      preferred_travel_styles: ['Comfort'],
    }),
  });
  await requireOk(response, 'User-scoped traveller profile update');
  const completeResponse = await postgrest('/rest/v1/rpc/complete_onboarding', token, {
    method: 'POST',
    body: '{}',
  });
  await requireOk(completeResponse, 'User-scoped traveller onboarding completion');
}

async function completePlannerOnboarding(userId: string, token: string): Promise<void> {
  const response = await postgrest(`/rest/v1/planner_profiles?user_id=eq.${userId}`, token, {
    method: 'PATCH',
    body: JSON.stringify({
      business_name: 'Phase Test Travel',
      business_description: 'A test business description long enough for onboarding.',
      phone: '9876543210',
      city: 'Bengaluru',
      state: 'Karnataka',
      business_categories: ['Adventure travel'],
    }),
  });
  await requireOk(response, 'User-scoped planner profile update');
  const completeResponse = await postgrest('/rest/v1/rpc/complete_onboarding', token, {
    method: 'POST',
    body: '{}',
  });
  await requireOk(completeResponse, 'User-scoped planner onboarding completion');
}

async function prepareUser(
  accountType: 'traveller' | 'planner' | null,
  onboardingStatus: OnboardingStatus,
): Promise<TestUser> {
  const authUser = await createAuthUser();
  if (accountType) {
    await chooseRole(authUser.accessToken, accountType);
    if (onboardingStatus === 'complete') {
      await updateOwnProfile(authUser.id, authUser.accessToken);
      if (accountType === 'traveller') {
        await completeTravellerOnboarding(authUser.id, authUser.accessToken);
      } else {
        await completePlannerOnboarding(authUser.id, authUser.accessToken);
      }
    }
  }
  const user: TestUser = {
    ...authUser,
    profile: { userId: authUser.id, accountType, onboardingStatus },
  };
  createdUsers.push(user);
  return user;
}

async function getUnusedLoopbackPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Could not reserve a local test port');
  const port = address.port;
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  return port;
}

async function startIsolatedLocalBackend(
  overrides: { SUPABASE_URL?: string; SUPABASE_JWKS_URL?: string },
): Promise<{ child: ChildProcess; url: string }> {
  const started = await startChildWithReadiness(() => spawn(
    process.execPath,
    ['--import', 'tsx', 'tests/integration/childServer.ts'],
    {
      cwd: process.cwd(),
      env: buildChildEnvironment(process.env, overrides),
      stdio: ['ignore', 'pipe', 'ignore'],
    },
  ));
  return { child: started.child, url: `http://127.0.0.1:${started.port}` };
}

function invalidSignature(token: string): string {
  const parts = token.split('.');
  const signature = parts[2];
  if (!signature) throw new Error('Local Auth returned a malformed token');
  parts[2] = `${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}`;
  return parts.join('.');
}

describe('Phase 2.7 local Supabase integration', () => {
  beforeAll(async () => {
    const [authResponse, jwksResponse] = await Promise.all([
      fetchLocalSupabase(`${supabaseUrl}/auth/v1/health`, { signal: AbortSignal.timeout(5_000) }),
      fetchLocalSupabase(jwksUrl, { signal: AbortSignal.timeout(5_000) }),
    ]).catch(() => {
      throw new Error('Expected local Supabase Auth and JWKS endpoints are unavailable');
    });
    if (!authResponse.ok || !jwksResponse.ok) {
      throw new Error('Expected local Supabase Auth and JWKS endpoints are unavailable');
    }
    const jwks = await jwksResponse.json() as { keys?: Array<{ alg?: string; kty?: string }> };
    if (!jwks.keys?.some((key) => key.alg === 'ES256' && key.kty === 'EC')) {
      throw new Error('Local JWKS does not expose the expected ES256 signing key');
    }

    app = createApp();
    const specifications: Array<['traveller' | 'planner' | null, OnboardingStatus]> = [
      [null, 'role_selection_required'],
      ['traveller', 'profile_incomplete'],
      ['planner', 'profile_incomplete'],
      ['traveller', 'complete'],
      ['planner', 'complete'],
    ];
    for (const [accountType, onboardingStatus] of specifications) {
      await prepareUser(accountType, onboardingStatus);
    }
  }, 60_000);

  it.each([
    ['roleless user', 0, null, 'role_selection_required'],
    ['traveller with incomplete onboarding', 1, 'traveller', 'profile_incomplete'],
    ['planner with incomplete onboarding', 2, 'planner', 'profile_incomplete'],
    ['completed traveller', 3, 'traveller', 'complete'],
    ['completed planner', 4, 'planner', 'complete'],
  ] as const)(
    '%s receives its own resolved profile through real JWT and PostgREST verification',
    async (_label, index, accountType, onboardingStatus) => {
      const user = createdUsers[index];
      if (!user) throw new Error('Integration fixture was not created');
      const response = await request(app)
        .get('/api/v1/me?userId=00000000-0000-0000-0000-000000000000')
        .set('Authorization', `Bearer ${user.accessToken}`);

      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        success: true,
        data: {
          profile: {
            userId: user.id,
            accountType,
            onboardingStatus,
          },
        },
      });
      expect(JSON.stringify(response.body)).not.toContain(user.accessToken);
    },
  );

  it('rejects an invalid signature through the real authentication middleware', async () => {
    const user = createdUsers[0];
    if (!user) throw new Error('Integration fixture was not created');
    const response = await request(app)
      .get('/api/v1/me')
      .set('Authorization', `Bearer ${invalidSignature(user.accessToken)}`);
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('INVALID_TOKEN');
    expect(bodyContainsToken(response.body, user.accessToken)).toBe(false);
  });

  it('rejects a token when the real verifier is configured with the wrong issuer or audience', async () => {
    const user = createdUsers[0];
    if (!user) throw new Error('Integration fixture was not created');
    const wrongIssuerVerifier = createJwtVerifier({ jwksUrl, issuer: `${issuer}/wrong`, audience });
    const wrongAudienceVerifier = createJwtVerifier({ jwksUrl, issuer, audience: 'wrong-audience' });

    await expect(wrongIssuerVerifier(user.accessToken)).rejects.toMatchObject({ statusCode: 401 });
    await expect(wrongAudienceVerifier(user.accessToken)).rejects.toMatchObject({ statusCode: 401 });
  });

  it('keeps PostgREST profile reads constrained by the user JWT RLS context', async () => {
    const owner = createdUsers[0];
    const other = createdUsers[1];
    if (!owner || !other) throw new Error('Integration fixtures were not created');

    const ownResponse = await postgrest(
      `/rest/v1/profiles?select=user_id,account_type,onboarding_status&user_id=eq.${owner.id}`,
      owner.accessToken,
    );
    await requireOk(ownResponse, 'User-scoped own-profile read');
    expect(await ownResponse.json()).toEqual([{
      user_id: owner.id,
      account_type: null,
      onboarding_status: 'role_selection_required',
    }]);

    const crossUserResponse = await postgrest(
      `/rest/v1/profiles?select=user_id,account_type,onboarding_status&user_id=eq.${other.id}`,
      owner.accessToken,
    );
    await requireOk(crossUserResponse, 'User-scoped cross-user profile read');
    expect(await crossUserResponse.json()).toEqual([]);

    const endpointResponse = await request(app)
      .get(`/api/v1/me?userId=${other.id}`)
      .set('Authorization', `Bearer ${owner.accessToken}`);
    expect(endpointResponse.status).toBe(200);
    expect(endpointResponse.body.data.profile.userId).toBe(owner.id);
  });

  it('returns safe 503 when the real verifier cannot retrieve local JWKS', async () => {
    const user = createdUsers[0];
    if (!user) throw new Error('Integration fixture was not created');
    const closedPort = await getUnusedLoopbackPort();
    const { child, url } = await startIsolatedLocalBackend({
      SUPABASE_JWKS_URL: `http://127.0.0.1:${closedPort}/auth/v1/.well-known/jwks.json`,
    });
    try {
      const response = await request(url)
        .get('/api/v1/me')
        .set('Authorization', `Bearer ${user.accessToken}`);
      expect(response.status).toBe(503);
      expect(response.body.error).toEqual({
        code: 'JWKS_UNAVAILABLE',
        message: 'Token verification is temporarily unavailable',
      });
      expect(bodyContainsToken(response.body, user.accessToken)).toBe(false);
    } finally {
      await stopChild(child);
    }
  });

  it('returns safe service-unavailable when local PostgREST is unreachable', async () => {
    const user = createdUsers[0];
    if (!user) throw new Error('Integration fixture was not created');
    const closedPort = await getUnusedLoopbackPort();
    const { child, url } = await startIsolatedLocalBackend({
      SUPABASE_URL: `http://127.0.0.1:${closedPort}`,
    });
    try {
      const response = await request(url)
        .get('/api/v1/me')
        .set('Authorization', `Bearer ${user.accessToken}`);
      expect(response.status).toBe(503);
      expect(response.body.error).toEqual({
        code: 'PROFILE_SERVICE_UNAVAILABLE',
        message: 'Profile information is temporarily unavailable',
      });
      expect(bodyContainsToken(response.body, user.accessToken)).toBe(false);
    } finally {
      await stopChild(child);
    }
  });
});

function bodyContainsToken(body: unknown, token: string): boolean {
  return JSON.stringify(body).includes(token);
}
