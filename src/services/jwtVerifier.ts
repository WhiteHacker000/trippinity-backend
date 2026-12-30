import {
  errors as joseErrors,
  createRemoteJWKSet,
  jwtVerify,
  type JWTPayload,
  type RemoteJWKSetOptions,
} from 'jose';
import { z } from 'zod';

import { env } from '../config/env';
import { ApiError } from '../utils/ApiError';

const uuidSchema = z.string().uuid();

export interface VerifiedIdentity {
  readonly userId: string;
  readonly issuer: string;
  readonly audience: string | string[];
  readonly expiresAt: number;
}

export interface JwtVerifierConfig {
  jwksUrl: string;
  issuer: string;
  audience: string;
}

function unauthorized(code: string, message: string): ApiError {
  return new ApiError(401, code, message);
}

const jwksNetworkErrorCodes = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EPIPE',
  'ERR_SOCKET_CLOSED',
  'ECONNABORTED',
  'EHOSTDOWN',
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
]);

function isJwksNetworkError(err: unknown): boolean {
  let current: unknown = err;
  while (current instanceof Error) {
    const code = (current as NodeJS.ErrnoException).code;
    if (
      code &&
      (jwksNetworkErrorCodes.has(code) || code.startsWith('ERR_TLS_') || code.startsWith('ERR_SSL_'))
    ) {
      return true;
    }
    current = current.cause;
  }
  return false;
}

export function mapVerificationError(err: unknown): ApiError {
  if (err instanceof joseErrors.JWTExpired) {
    return unauthorized('TOKEN_EXPIRED', 'Access token has expired');
  }

  if (err instanceof joseErrors.JOSEAlgNotAllowed) {
    return unauthorized('UNSUPPORTED_TOKEN_ALGORITHM', 'Access token algorithm is not allowed');
  }

  if (err instanceof joseErrors.JWTClaimValidationFailed) {
    if (err.claim === 'iss') {
      return unauthorized('INVALID_TOKEN_ISSUER', 'Access token issuer is invalid');
    }
    if (err.claim === 'aud') {
      return unauthorized('INVALID_TOKEN_AUDIENCE', 'Access token audience is invalid');
    }
    return unauthorized('INVALID_TOKEN_CLAIMS', 'Access token claims are invalid');
  }

  if (err instanceof joseErrors.JWKSNoMatchingKey) {
    return unauthorized('UNKNOWN_SIGNING_KEY', 'Access token signing key is not recognized');
  }

  if (
    err instanceof joseErrors.JWTInvalid ||
    err instanceof joseErrors.JWSInvalid ||
    err instanceof joseErrors.JWSSignatureVerificationFailed ||
    err instanceof joseErrors.JOSENotSupported ||
    err instanceof joseErrors.JWEInvalid ||
    err instanceof joseErrors.JWEDecryptionFailed
  ) {
    return unauthorized('INVALID_TOKEN', 'Access token is invalid');
  }

  if (
    err instanceof joseErrors.JWKSTimeout ||
    err instanceof joseErrors.JWKSInvalid ||
    err instanceof joseErrors.JWKInvalid ||
    err instanceof joseErrors.JWKSMultipleMatchingKeys ||
    (err instanceof joseErrors.JOSEError && err.code === 'ERR_JOSE_GENERIC') ||
    isJwksNetworkError(err)
  ) {
    return new ApiError(503, 'JWKS_UNAVAILABLE', 'Token verification is temporarily unavailable');
  }

  return unauthorized('INVALID_TOKEN', 'Access token is invalid');
}

function requiredIdentityClaims(payload: JWTPayload): VerifiedIdentity {
  const userId = uuidSchema.safeParse(payload.sub);
  if (!userId.success) {
    throw unauthorized('INVALID_TOKEN_SUBJECT', 'Access token subject is invalid');
  }

  if (typeof payload.iss !== 'string' || typeof payload.exp !== 'number') {
    throw unauthorized('INVALID_TOKEN_CLAIMS', 'Access token claims are invalid');
  }

  const audience = payload.aud;
  if (typeof audience !== 'string' && !Array.isArray(audience)) {
    throw unauthorized('INVALID_TOKEN_CLAIMS', 'Access token claims are invalid');
  }

  return {
    userId: userId.data,
    issuer: payload.iss,
    audience,
    expiresAt: payload.exp,
  };
}

export function createJwtVerifier(
  config: JwtVerifierConfig,
  jwksOptions: Pick<RemoteJWKSetOptions, 'cooldownDuration'> = {},
) {
  const jwks = createRemoteJWKSet(new URL(config.jwksUrl), {
    timeoutDuration: 5_000,
    cooldownDuration: jwksOptions.cooldownDuration ?? 30_000,
    cacheMaxAge: 10 * 60_000,
  });

  return async function verifyToken(token: string): Promise<VerifiedIdentity> {
    if (typeof token !== 'string' || token.length === 0) {
      throw unauthorized('INVALID_TOKEN', 'Access token is invalid');
    }

    try {
      const { payload } = await jwtVerify(token, jwks, {
        algorithms: ['ES256'],
        issuer: config.issuer,
        audience: config.audience,
        requiredClaims: ['sub', 'iss', 'aud', 'exp'],
      });

      return requiredIdentityClaims(payload);
    } catch (err) {
      if (err instanceof ApiError) throw err;
      throw mapVerificationError(err);
    }
  };
}

const verifyConfiguredToken = createJwtVerifier({
  jwksUrl: env.SUPABASE_JWKS_URL,
  issuer: env.SUPABASE_JWT_ISSUER,
  audience: env.SUPABASE_JWT_AUDIENCE,
});

export function verifyAccessToken(token: string): Promise<VerifiedIdentity> {
  return verifyConfiguredToken(token);
}
