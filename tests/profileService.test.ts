import { describe, expect, it, vi } from 'vitest';

import {
  createProfileService,
  type ProfileFetch,
} from '../src/services/profileService';
import { ApiError } from '../src/utils/ApiError';

const userId = '7be6f18e-8d45-4d13-b8c0-a9434890827f';
const publishableKey = 'test-publishable-key';
const accessToken = 'verified-user-access-token';

function profileRow(overrides: Record<string, unknown> = {}) {
  return {
    user_id: userId,
    account_type: 'traveller',
    onboarding_status: 'profile_incomplete',
    ...overrides,
  };
}

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeService(fetchMock: ReturnType<typeof vi.fn<ProfileFetch>>) {
  return createProfileService({
    supabaseUrl: 'http://127.0.0.1:54321',
    publishableKey,
    fetch: fetchMock,
    timeoutMs: 250,
  });
}

describe('profile service', () => {
  it.each([
    ['traveller', 'profile_incomplete'],
    ['traveller', 'complete'],
    ['planner', 'complete'],
    ['planner', 'profile_incomplete'],
  ] as const)('returns a validated %s profile with %s status', async (accountType, onboardingStatus) => {
    const fetchMock = vi.fn<ProfileFetch>().mockResolvedValue(
      response([profileRow({ account_type: accountType, onboarding_status: onboardingStatus })]),
    );
    const resolveProfile = makeService(fetchMock);

    const profile = await resolveProfile(userId, accessToken);

    expect(profile).toEqual({ userId, accountType, onboardingStatus });
  });

  it('accepts a roleless profile at role selection', async () => {
    const fetchMock = vi.fn<ProfileFetch>().mockResolvedValue(
      response([profileRow({ account_type: null, onboarding_status: 'role_selection_required' })]),
    );
    const resolveProfile = makeService(fetchMock);

    await expect(resolveProfile(userId, accessToken)).resolves.toEqual({
      userId,
      accountType: null,
      onboardingStatus: 'role_selection_required',
    });
  });

  it('uses the verified UUID and user bearer with the publishable key and selected columns', async () => {
    const fetchMock = vi.fn<ProfileFetch>().mockResolvedValue(response([profileRow()]));
    const resolveProfile = makeService(fetchMock);

    await resolveProfile(userId, accessToken);

    const [input, init] = fetchMock.mock.calls[0] ?? [];
    expect(input).toBeInstanceOf(URL);
    const url = new URL(String(input));
    expect(url.pathname).toBe('/rest/v1/profiles');
    expect(url.searchParams.get('user_id')).toBe(`eq.${userId}`);
    expect(url.searchParams.get('select')).toBe('user_id,account_type,onboarding_status');
    expect(init?.method).toBe('GET');
    expect(init?.redirect).toBe('error');
    expect(new Headers(init?.headers).get('authorization')).toBe(`Bearer ${accessToken}`);
    expect(new Headers(init?.headers).get('apikey')).toBe(publishableKey);
    expect(new Headers(init?.headers).get('apikey')).not.toContain('service_role');
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('maps an empty result to profile not found', async () => {
    const resolveProfile = makeService(
      vi.fn<ProfileFetch>().mockResolvedValue(response([])),
    );

    await expect(resolveProfile(userId, accessToken)).rejects.toMatchObject({
      statusCode: 404,
      code: 'NOT_FOUND',
    });
  });

  it('rejects multiple matching profiles as an invalid upstream response', async () => {
    const resolveProfile = makeService(
      vi.fn<ProfileFetch>().mockResolvedValue(response([profileRow(), profileRow()])),
    );

    await expect(resolveProfile(userId, accessToken)).rejects.toMatchObject({
      statusCode: 502,
      code: 'INVALID_PROFILE_RESPONSE',
    });
  });

  it.each([
    ['invalid UUID', profileRow({ user_id: 'not-a-uuid' })],
    ['mismatched user UUID', profileRow({ user_id: '943f44d0-9536-4eb5-bd6c-94953c5fa74c' })],
    ['invalid account type', profileRow({ account_type: 'admin' })],
    ['unknown onboarding status', profileRow({ onboarding_status: 'pending' })],
    ['missing onboarding status', { user_id: userId, account_type: 'traveller' }],
  ])('rejects upstream profile data with %s', async (_label, invalidRow) => {
    const resolveProfile = makeService(
      vi.fn<ProfileFetch>().mockResolvedValue(response([invalidRow])),
    );

    await expect(resolveProfile(userId, accessToken)).rejects.toMatchObject({
      statusCode: 502,
      code: 'INVALID_PROFILE_RESPONSE',
    });
  });

  it.each([
    ['roleless profile marked incomplete', null, 'profile_incomplete'],
    ['roleless profile marked complete', null, 'complete'],
    ['traveller at role selection', 'traveller', 'role_selection_required'],
    ['planner at role selection', 'planner', 'role_selection_required'],
  ] as const)('rejects the inconsistent Phase 1A state: %s', async (_label, accountType, onboardingStatus) => {
    const resolveProfile = makeService(
      vi.fn<ProfileFetch>().mockResolvedValue(
        response([profileRow({ account_type: accountType, onboarding_status: onboardingStatus })]),
      ),
    );

    await expect(resolveProfile(userId, accessToken)).rejects.toMatchObject({
      statusCode: 502,
      code: 'INVALID_PROFILE_RESPONSE',
    });
  });

  it.each([
    [400, 502, 'PROFILE_SERVICE_ERROR'],
    [401, 502, 'PROFILE_SERVICE_ERROR'],
    [500, 503, 'PROFILE_SERVICE_UNAVAILABLE'],
    [503, 503, 'PROFILE_SERVICE_UNAVAILABLE'],
  ])('maps Supabase HTTP %i without exposing response details', async (upstreamStatus, statusCode, code) => {
    const fetchMock = vi.fn<ProfileFetch>().mockResolvedValue(
      new Response('sensitive upstream details', { status: upstreamStatus }),
    );
    const resolveProfile = makeService(fetchMock);

    await expect(resolveProfile(userId, accessToken)).rejects.toMatchObject({
      statusCode,
      code,
      message: expect.not.stringContaining('sensitive upstream details'),
    });
  });

  it('maps network failures without retaining upstream error details', async () => {
    const fetchMock = vi.fn<ProfileFetch>().mockRejectedValue(new Error('socket detail'));
    const resolveProfile = makeService(fetchMock);

    await expect(resolveProfile(userId, accessToken)).rejects.toMatchObject({
      statusCode: 503,
      code: 'PROFILE_SERVICE_UNAVAILABLE',
      message: expect.not.stringContaining('socket detail'),
    });
  });

  it('maps timeout failures to a safe service timeout', async () => {
    const fetchMock = vi.fn<ProfileFetch>().mockRejectedValue(
      new DOMException('request timed out', 'TimeoutError'),
    );
    const resolveProfile = makeService(fetchMock);

    await expect(resolveProfile(userId, accessToken)).rejects.toMatchObject({
      statusCode: 503,
      code: 'PROFILE_SERVICE_TIMEOUT',
      message: 'Profile lookup timed out',
    });
  });

  it('maps a response-body timeout to the same safe service timeout', async () => {
    const bodyTimeoutResponse = new Response(null, { status: 200 });
    vi.spyOn(bodyTimeoutResponse, 'json').mockRejectedValue(
      new DOMException('body read timed out', 'TimeoutError'),
    );
    const resolveProfile = makeService(
      vi.fn<ProfileFetch>().mockResolvedValue(bodyTimeoutResponse),
    );

    await expect(resolveProfile(userId, accessToken)).rejects.toMatchObject({
      statusCode: 503,
      code: 'PROFILE_SERVICE_TIMEOUT',
      message: 'Profile lookup timed out',
    });
  });

  it('maps response-body network failures to service unavailable', async () => {
    const interruptedBodyResponse = new Response(null, { status: 200 });
    vi.spyOn(interruptedBodyResponse, 'json').mockRejectedValue(new TypeError('socket reset'));
    const resolveProfile = makeService(
      vi.fn<ProfileFetch>().mockResolvedValue(interruptedBodyResponse),
    );

    await expect(resolveProfile(userId, accessToken)).rejects.toMatchObject({
      statusCode: 503,
      code: 'PROFILE_SERVICE_UNAVAILABLE',
      message: expect.not.stringContaining('socket reset'),
    });
  });

  it('maps malformed JSON to a safe upstream response error', async () => {
    const resolveProfile = makeService(
      vi.fn<ProfileFetch>().mockResolvedValue(new Response('{', { status: 200 })),
    );

    await expect(resolveProfile(userId, accessToken)).rejects.toMatchObject({
      statusCode: 502,
      code: 'INVALID_PROFILE_RESPONSE',
    });
  });

  it('returns only safe API errors for upstream failures', async () => {
    const resolveProfile = makeService(
      vi.fn<ProfileFetch>().mockRejectedValue(new Error(`token=${accessToken}`)),
    );

    try {
      await resolveProfile(userId, accessToken);
      throw new Error('Expected profile lookup to fail');
    } catch (error) {
      expect(error).toBeInstanceOf(ApiError);
      if (error instanceof Error) {
        expect(error.message).not.toContain(accessToken);
      }
    }
  });
});
