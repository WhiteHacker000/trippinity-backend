import { createServer, type Server } from 'node:http';

import { exportJWK, generateKeyPair, SignJWT, type JWK, type KeyLike } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { envSchema } from '../src/config/env';
import { createJwtVerifier, mapVerificationError } from '../src/services/jwtVerifier';
import { ApiError } from '../src/utils/ApiError';

const issuer = 'http://127.0.0.1:54321/auth/v1';
const audience = 'authenticated';
const subject = '7be6f18e-8d45-4d13-b8c0-a9434890827f';
const keyId = 'phase-2-test-key';

describe('Supabase JWT environment validation', () => {
  it('permits local loopback HTTP in development', () => {
    expect(
      envSchema.safeParse({
        NODE_ENV: 'development',
        SUPABASE_PUBLISHABLE_KEY: 'test-publishable-key',
        SUPABASE_JWKS_URL: 'http://127.0.0.1:54321/auth/v1/.well-known/jwks.json',
      }).success,
    ).toBe(true);
  });

  it('permits loopback HTTP for the Supabase API URL in non-production', () => {
    for (const url of ['http://localhost:54321', 'http://127.0.0.1:54321', 'http://[::1]:54321']) {
      expect(
        envSchema.safeParse({
          NODE_ENV: 'development',
          SUPABASE_URL: url,
          SUPABASE_PUBLISHABLE_KEY: 'test-publishable-key',
        }).success,
      ).toBe(true);
    }
  });

  it('rejects remote HTTP Supabase API URLs outside production too', () => {
    expect(
      envSchema.safeParse({
        NODE_ENV: 'development',
        SUPABASE_URL: 'http://supabase.example',
        SUPABASE_PUBLISHABLE_KEY: 'test-publishable-key',
      }).success,
    ).toBe(false);
  });

  it('requires HTTPS for production Supabase API URLs', () => {
    expect(
      envSchema.safeParse({
        NODE_ENV: 'production',
        FRONTEND_URL: 'https://frontend.example',
        SUPABASE_URL: 'https://supabase.example',
        SUPABASE_JWKS_URL: 'https://supabase.example/auth/v1/.well-known/jwks.json',
        SUPABASE_JWT_ISSUER: 'https://supabase.example/auth/v1',
        SUPABASE_PUBLISHABLE_KEY: 'test-publishable-key',
      }).success,
    ).toBe(true);

    for (const url of ['http://supabase.example', 'http://127.0.0.1:54321']) {
      expect(
        envSchema.safeParse({
          NODE_ENV: 'production',
          FRONTEND_URL: 'https://frontend.example',
          SUPABASE_URL: url,
          SUPABASE_JWKS_URL: 'https://supabase.example/auth/v1/.well-known/jwks.json',
          SUPABASE_JWT_ISSUER: 'https://supabase.example/auth/v1',
          SUPABASE_PUBLISHABLE_KEY: 'test-publishable-key',
        }).success,
      ).toBe(false);
    }
  });

  it('rejects non-loopback HTTP in development', () => {
    expect(
      envSchema.safeParse({
        NODE_ENV: 'development',
        SUPABASE_PUBLISHABLE_KEY: 'test-publishable-key',
        SUPABASE_JWKS_URL: 'http://supabase.example/auth/v1/.well-known/jwks.json',
      }).success,
    ).toBe(false);
  });

  it('rejects HTTP JWKS URLs in production, including loopback', () => {
    expect(
      envSchema.safeParse({
        NODE_ENV: 'production',
        FRONTEND_URL: 'https://frontend.example',
        SUPABASE_URL: 'https://supabase.example',
        SUPABASE_PUBLISHABLE_KEY: 'test-publishable-key',
        SUPABASE_JWKS_URL: 'http://127.0.0.1:54321/auth/v1/.well-known/jwks.json',
        SUPABASE_JWT_ISSUER: 'https://supabase.example/auth/v1',
      }).success,
    ).toBe(false);
  });

  it('permits HTTPS JWKS URLs in production', () => {
    expect(
      envSchema.safeParse({
        NODE_ENV: 'production',
        FRONTEND_URL: 'https://frontend.example',
        SUPABASE_URL: 'https://supabase.example',
        SUPABASE_PUBLISHABLE_KEY: 'test-publishable-key',
        SUPABASE_JWKS_URL: 'https://supabase.example/auth/v1/.well-known/jwks.json',
        SUPABASE_JWT_ISSUER: 'https://supabase.example/auth/v1',
      }).success,
    ).toBe(true);
  });
});

let server: Server;
let endpoint: string;
let signingKey: KeyLike;
let otherSigningKey: KeyLike;
let rotatedSigningKey: KeyLike;
let publicJwk: JWK;
let rotatedPublicJwk: JWK;
let activeJwks: JWK[];
let jwksStatus = 200;
let jwksRedirectLocation: string | undefined;
let jwksRequestCount = 0;

beforeAll(async () => {
  const pair = await generateKeyPair('ES256');
  const otherPair = await generateKeyPair('ES256');
  const rotatedPair = await generateKeyPair('ES256');
  signingKey = pair.privateKey;
  otherSigningKey = otherPair.privateKey;
  publicJwk = { ...(await exportJWK(pair.publicKey)), alg: 'ES256', use: 'sig', kid: keyId };
  rotatedSigningKey = rotatedPair.privateKey;
  rotatedPublicJwk = {
    ...(await exportJWK(rotatedPair.publicKey)),
    alg: 'ES256',
    use: 'sig',
    kid: 'phase-2-rotated-key',
  };
  activeJwks = [publicJwk];

  server = createServer((_req, res) => {
    jwksRequestCount += 1;
    if (jwksStatus === -1) {
      res.socket?.destroy();
      return;
    }
    if ([301, 302, 303, 307, 308].includes(jwksStatus)) {
      res.writeHead(jwksStatus, { Location: jwksRedirectLocation }).end();
      return;
    }
    if (jwksStatus !== 200) {
      res.writeHead(jwksStatus).end();
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ keys: activeJwks }));
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Test JWKS server did not bind');
  endpoint = `http://127.0.0.1:${address.port}/.well-known/jwks.json`;
});

afterAll(async () => {
  if (!server?.listening) return;
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
});

async function token(options: {
  key?: KeyLike;
  kid?: string;
  issuer?: string;
  audience?: string;
  subject?: string;
  expired?: boolean;
  includeSubject?: boolean;
  includeIssuer?: boolean;
  includeAudience?: boolean;
  includeExpiration?: boolean;
  algorithm?: 'ES256' | 'HS256';
} = {}): Promise<string> {
  const algorithm = options.algorithm ?? 'ES256';
  const now = Math.floor(Date.now() / 1000);
  let jwt = new SignJWT({});

  if (options.includeSubject !== false) jwt = jwt.setSubject(options.subject ?? subject);
  if (options.includeIssuer !== false) jwt = jwt.setIssuer(options.issuer ?? issuer);
  if (options.includeAudience !== false) jwt = jwt.setAudience(options.audience ?? audience);
  jwt = jwt.setIssuedAt(options.expired ? now - 120 : now);
  if (options.includeExpiration !== false) {
    jwt = jwt.setExpirationTime(options.expired ? now - 60 : now + 300);
  }

  const key = algorithm === 'HS256'
    ? new TextEncoder().encode('generated-test-only-secret')
    : options.key ?? signingKey;
  return jwt
    .setProtectedHeader({ alg: algorithm, kid: options.kid ?? keyId })
    .sign(key);
}

function verifier(cooldownDuration?: number) {
  return createJwtVerifier(
    { jwksUrl: endpoint, issuer, audience },
    cooldownDuration === undefined ? {} : { cooldownDuration },
  );
}

function verify(options: Parameters<typeof token>[0] = {}) {
  return token(options).then((signedToken) => verifier()(signedToken));
}

async function expectAuthError(action: () => Promise<unknown>, code: string, statusCode = 401) {
  try {
    await action();
    expect.fail('Expected token verification to fail');
  } catch (err) {
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).code).toBe(code);
    expect((err as ApiError).statusCode).toBe(statusCode);
  }
}

describe('Supabase JWT verifier', () => {
  it('verifies an ES256 token and returns only verified identity claims', async () => {
    const identity = await verifier()(await token());

    expect(identity).toEqual({
      userId: subject,
      issuer,
      audience,
      expiresAt: expect.any(Number),
    });
    expect(identity).not.toHaveProperty('account_type');
    expect(identity).not.toHaveProperty('user_metadata');
  });

  it('rejects an expired token', async () => {
    await expectAuthError(() => verify({ expired: true }), 'TOKEN_EXPIRED');
  });

  it('rejects an invalid signature', async () => {
    await expectAuthError(
      () => verify({ key: otherSigningKey }),
      'INVALID_TOKEN',
    );
  });

  it('rejects an invalid issuer', async () => {
    await expectAuthError(
      () => verify({ issuer: 'http://wrong-issuer.example/auth/v1' }),
      'INVALID_TOKEN_ISSUER',
    );
  });

  it('rejects an invalid audience', async () => {
    await expectAuthError(
      () => verify({ audience: 'unauthorized' }),
      'INVALID_TOKEN_AUDIENCE',
    );
  });

  it('rejects an unsupported algorithm', async () => {
    await expectAuthError(
      () => verify({ algorithm: 'HS256' }),
      'UNSUPPORTED_TOKEN_ALGORITHM',
    );
  });

  it('rejects unsupported critical token features as an invalid token', async () => {
    const signedToken = await token();
    const [encodedHeader, encodedPayload, signature] = signedToken.split('.');
    const header = JSON.parse(Buffer.from(encodedHeader!, 'base64url').toString('utf8')) as {
      crit?: string[];
    };
    header.crit = ['unsupported-test-extension'];
    const encodedCriticalHeader = Buffer.from(JSON.stringify(header)).toString('base64url');
    const unsupportedToken = `${encodedCriticalHeader}.${encodedPayload}.${signature}`;

    await expectAuthError(
      () => verifier()(unsupportedToken),
      'INVALID_TOKEN',
    );
  });

  it('rejects a missing subject claim', async () => {
    await expectAuthError(
      () => verify({ includeSubject: false }),
      'INVALID_TOKEN_CLAIMS',
    );
  });

  it('rejects a missing issuer claim', async () => {
    await expectAuthError(
      () => verify({ includeIssuer: false }),
      'INVALID_TOKEN_ISSUER',
    );
  });

  it('rejects a missing audience claim', async () => {
    await expectAuthError(
      () => verify({ includeAudience: false }),
      'INVALID_TOKEN_AUDIENCE',
    );
  });

  it('rejects a subject that is not a UUID', async () => {
    await expectAuthError(
      () => verify({ subject: 'not-a-uuid' }),
      'INVALID_TOKEN_SUBJECT',
    );
  });

  it('rejects a missing expiration claim', async () => {
    await expectAuthError(
      () => verify({ includeExpiration: false }),
      'INVALID_TOKEN_CLAIMS',
    );
  });

  it('rejects an unknown signing key ID', async () => {
    await expectAuthError(
      () => verify({ kid: 'unknown-test-key' }),
      'UNKNOWN_SIGNING_KEY',
    );
  });

  it('refreshes cached JWKS and accepts a newly introduced valid signing key', async () => {
    const verifyWithRefresh = verifier(0);
    const initialIdentity = await verifyWithRefresh(await token());
    expect(initialIdentity.userId).toBe(subject);

    activeJwks = [publicJwk, rotatedPublicJwk];
    const rotatedIdentity = await verifyWithRefresh(
      await token({ key: rotatedSigningKey, kid: 'phase-2-rotated-key' }),
    );

    expect(rotatedIdentity.userId).toBe(subject);
  });

  it('rejects a malformed token', async () => {
    await expectAuthError(() => verifier()('not.a.jwt'), 'INVALID_TOKEN');
  });

  it('returns a safe 503 when the JWKS endpoint is unavailable', async () => {
    jwksStatus = 503;
    try {
      await expectAuthError(() => verify(), 'JWKS_UNAVAILABLE', 503);
    } finally {
      jwksStatus = 200;
    }
  });

  it('returns a safe 503 when the JWKS network connection fails', async () => {
    jwksStatus = -1;
    try {
      await expectAuthError(() => verify(), 'JWKS_UNAVAILABLE', 503);
    } finally {
      jwksStatus = 200;
    }
  });

  it.each([301, 302, 303, 307, 308])(
    'does not follow a JWKS HTTP %i redirect to another loopback port',
    async (status) => {
      let destinationRequests = 0;
      const destination = createServer((_req, res) => {
        destinationRequests += 1;
        res.writeHead(200, { 'content-type': 'application/json' }).end(
          JSON.stringify({ keys: activeJwks }),
        );
      });
      await new Promise<void>((resolve, reject) => {
        destination.once('error', reject);
        destination.listen(0, '127.0.0.1', resolve);
      });
      const address = destination.address();
      if (!address || typeof address === 'string') throw new Error('Redirect target failed to bind');

      jwksStatus = status;
      jwksRedirectLocation = `http://127.0.0.1:${address.port}/redirected-jwks`;
      try {
        await expectAuthError(() => verify(), 'JWKS_UNAVAILABLE', 503);
        expect(destinationRequests).toBe(0);
      } finally {
        jwksStatus = 200;
        jwksRedirectLocation = undefined;
        await new Promise<void>((resolve, reject) => {
          destination.close((error) => (error ? reject(error) : resolve()));
        });
      }
    },
  );

  it('does not follow a JWKS redirect to a cross-origin HTTPS target', async () => {
    let destinationConnections = 0;
    const destination = createServer((_req, res) => {
      destinationConnections += 1;
      res.writeHead(204).end();
    });
    destination.on('connection', (socket) => socket.destroy());
    await new Promise<void>((resolve, reject) => {
      destination.once('error', reject);
      destination.listen(0, '127.0.0.1', resolve);
    });
    const address = destination.address();
    if (!address || typeof address === 'string') throw new Error('Redirect target failed to bind');

    jwksStatus = 307;
    jwksRedirectLocation = `https://127.0.0.1:${address.port}/redirected-jwks`;
    try {
      await expectAuthError(() => verify(), 'JWKS_UNAVAILABLE', 503);
      expect(destinationConnections).toBe(0);
    } finally {
      jwksStatus = 200;
      jwksRedirectLocation = undefined;
      await new Promise<void>((resolve, reject) => {
        destination.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it('does not send an external HTTPS request for an external-host JWKS redirect', async () => {
    const requestsBeforeRedirect = jwksRequestCount;
    jwksStatus = 302;
    jwksRedirectLocation = 'https://example.com/.well-known/redirected-jwks.json';
    try {
      await expectAuthError(() => verify(), 'JWKS_UNAVAILABLE', 503);
      // jose's Node JWKS transport performs one request to the configured
      // loopback URL and treats non-200 as an error; it never requests Location.
      expect(jwksRequestCount - requestsBeforeRedirect).toBe(1);
    } finally {
      jwksStatus = 200;
      jwksRedirectLocation = undefined;
    }
  });

  it.each(['ERR_TLS_CERT_ALTNAME_INVALID', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE'])(
    'classifies jose-propagated TLS transport error %s as infrastructure failure',
    (code) => {
      const tlsError = Object.assign(new Error('TLS transport failed'), { code });
      const mapped = mapVerificationError(tlsError);

      expect(mapped).toMatchObject({
        statusCode: 503,
        code: 'JWKS_UNAVAILABLE',
        message: 'Token verification is temporarily unavailable',
      });
    },
  );

  it('classifies a wrapped TLS transport failure as infrastructure failure', () => {
    const cause = Object.assign(new Error('certificate validation failed'), {
      code: 'CERT_HAS_EXPIRED',
    });
    const mapped = mapVerificationError(new Error('JWKS request failed', { cause }));

    expect(mapped.statusCode).toBe(503);
    expect(mapped.code).toBe('JWKS_UNAVAILABLE');
  });
});
