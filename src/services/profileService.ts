import { z } from 'zod';

import { env } from '../config/env';
import { ApiError } from '../utils/ApiError';

const accountTypeSchema = z.enum(['traveller', 'planner']);
const onboardingStatusSchema = z.enum([
  'role_selection_required',
  'profile_incomplete',
  'complete',
]);

const profileRowSchema = z.object({
  user_id: z.string().uuid(),
  account_type: accountTypeSchema.nullable(),
  onboarding_status: onboardingStatusSchema,
}).strict().superRefine((profile, ctx) => {
  const isRoleSelectionRequired = profile.onboarding_status === 'role_selection_required';
  if (isRoleSelectionRequired !== (profile.account_type === null)) {
    ctx.addIssue({
      code: 'custom',
      path: ['account_type'],
      message: 'Profile account type is inconsistent with onboarding status',
    });
  }
});

const profileRowsSchema = z.array(profileRowSchema);

export type AccountType = z.infer<typeof accountTypeSchema>;
export type OnboardingStatus = z.infer<typeof onboardingStatusSchema>;

export interface ResolvedProfile {
  readonly userId: string;
  readonly accountType: AccountType | null;
  readonly onboardingStatus: OnboardingStatus;
}

export type ProfileFetch = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export interface ProfileServiceConfig {
  readonly supabaseUrl: string;
  readonly publishableKey: string;
  readonly fetch?: ProfileFetch;
  readonly timeoutMs?: number;
}

function upstreamFailure(): ApiError {
  return new ApiError(
    503,
    'PROFILE_SERVICE_UNAVAILABLE',
    'Profile information is temporarily unavailable',
  );
}

function invalidUpstreamResponse(): ApiError {
  return new ApiError(502, 'INVALID_PROFILE_RESPONSE', 'Profile service returned an invalid response');
}

function isTimeoutError(error: unknown): boolean {
  return error instanceof Error &&
    (error.name === 'TimeoutError' || error.name === 'AbortError');
}

export function createProfileService(config: ProfileServiceConfig) {
  const fetchProfile = config.fetch ?? globalThis.fetch;
  const timeoutMs = config.timeoutMs ?? 5_000;

  return async function resolveProfile(
    userId: string,
    accessToken: string,
  ): Promise<ResolvedProfile> {
    const profileUrl = new URL('/rest/v1/profiles', config.supabaseUrl);
    profileUrl.searchParams.set('select', 'user_id,account_type,onboarding_status');
    profileUrl.searchParams.set('user_id', `eq.${userId}`);
    profileUrl.searchParams.set('limit', '2');

    let response: Response;
    try {
      response = await fetchProfile(profileUrl, {
        method: 'GET',
        redirect: 'error',
        headers: {
          Accept: 'application/json',
          apikey: config.publishableKey,
          Authorization: `Bearer ${accessToken}`,
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      if (isTimeoutError(error)) {
        throw new ApiError(503, 'PROFILE_SERVICE_TIMEOUT', 'Profile lookup timed out');
      }
      throw upstreamFailure();
    }

    if (!response.ok) {
      if (response.status === 429 || response.status >= 500) {
        throw upstreamFailure();
      }
      throw new ApiError(502, 'PROFILE_SERVICE_ERROR', 'Profile service could not complete the request');
    }

    let responseBody: unknown;
    try {
      responseBody = await response.json();
    } catch (error) {
      if (isTimeoutError(error)) {
        throw new ApiError(503, 'PROFILE_SERVICE_TIMEOUT', 'Profile lookup timed out');
      }
      if (error instanceof TypeError) {
        throw upstreamFailure();
      }
      throw invalidUpstreamResponse();
    }

    const parsedRows = profileRowsSchema.safeParse(responseBody);
    if (!parsedRows.success) {
      throw invalidUpstreamResponse();
    }

    if (parsedRows.data.length === 0) {
      throw ApiError.notFound('Application profile was not found');
    }

    if (parsedRows.data.length !== 1) {
      throw invalidUpstreamResponse();
    }

    const row = parsedRows.data[0];
    if (!row || row.user_id !== userId) {
      throw invalidUpstreamResponse();
    }

    return {
      userId: row.user_id,
      accountType: row.account_type,
      onboardingStatus: row.onboarding_status,
    };
  };
}

const resolveConfiguredProfile = createProfileService({
  supabaseUrl: env.SUPABASE_URL,
  publishableKey: env.SUPABASE_PUBLISHABLE_KEY,
});

export function getProfileForUser(
  userId: string,
  accessToken: string,
): Promise<ResolvedProfile> {
  return resolveConfiguredProfile(userId, accessToken);
}
