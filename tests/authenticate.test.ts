import { createServer, type Server } from 'node:http';
import { createConnection } from 'node:net';

import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { VerifiedIdentity } from '../src/services/jwtVerifier';
import { verifyAccessToken } from '../src/services/jwtVerifier';
import { authenticate } from '../src/middleware/authenticate';
import { errorHandler } from '../src/middleware/errorHandler';
import { ApiError } from '../src/utils/ApiError';

vi.mock('../src/services/jwtVerifier', () => ({
  verifyAccessToken: vi.fn(),
}));

const identity: VerifiedIdentity = {
  userId: '7be6f18e-8d45-4d13-b8c0-a9434890827f',
  issuer: 'http://127.0.0.1:54321/auth/v1',
  audience: 'authenticated',
  expiresAt: 1_900_000_000,
};

function buildTestApp() {
  const app = express();
  let downstreamCalls = 0;

  app.get('/protected', authenticate, (req, res) => {
    downstreamCalls += 1;
    res.status(200).json({ identity: req.auth });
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
          `GET /protected HTTP/1.1\r\nHost: 127.0.0.1:${address.port}\r\n${authorizationLines}\r\nConnection: close\r\n\r\n`,
        );
      });
      socket.on('data', (chunk: Buffer) => chunks.push(chunk));
      socket.once('error', reject);
      socket.once('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    });
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

const verifierMock = vi.mocked(verifyAccessToken);

describe('authenticate middleware', () => {
  beforeEach(() => {
    verifierMock.mockReset();
  });

  it('rejects a missing Authorization header', async () => {
    const { app, downstreamCalls } = buildTestApp();
    const response = await request(app).get('/protected');

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHORIZED');
    expect(verifierMock).not.toHaveBeenCalled();
    expect(downstreamCalls()).toBe(0);
  });

  it('rejects an empty Bearer token', async () => {
    const { app, downstreamCalls } = buildTestApp();
    const response = await request(app).get('/protected').set('Authorization', 'Bearer ');

    expect(response.status).toBe(401);
    expect(verifierMock).not.toHaveBeenCalled();
    expect(downstreamCalls()).toBe(0);
  });

  it.each([
    [
      'same-cased duplicate Authorization fields',
      'Authorization: Bearer test.jwt.value\r\nAuthorization: Bearer test.jwt.value',
    ],
    [
      'differently cased duplicate Authorization fields',
      'Authorization: Bearer test.jwt.value\r\naUtHoRiZaTiOn: Bearer test.jwt.value',
    ],
  ])('rejects %s from a raw HTTP request', async (_caseName, authorizationLines) => {
    const { app } = buildTestApp();
    const response = await sendRawRequest(app, authorizationLines);
    const statusCode = Number(/^HTTP\/1\.1 (\d{3})/u.exec(response)?.[1]);
    const responseBody = response.split('\r\n\r\n', 2)[1];

    expect(statusCode).toBe(401);
    expect(JSON.parse(responseBody ?? '{}').error.code).toBe('UNAUTHORIZED');
    expect(verifierMock).not.toHaveBeenCalled();
  });

  it.each(['Bearer', 'Bearer token extra', 'Bearer\ttoken', 'Bearer token,other'])(
    'rejects malformed Bearer header %j',
    async (header) => {
      const { app, downstreamCalls } = buildTestApp();
      const response = await request(app).get('/protected').set('Authorization', header);

      expect(response.status).toBe(401);
      expect(verifierMock).not.toHaveBeenCalled();
      expect(downstreamCalls()).toBe(0);
    },
  );

  it('rejects unsupported authentication schemes', async () => {
    const { app, downstreamCalls } = buildTestApp();
    const response = await request(app)
      .get('/protected')
      .set('Authorization', 'Basic dXNlcjpwYXNz');

    expect(response.status).toBe(401);
    expect(verifierMock).not.toHaveBeenCalled();
    expect(downstreamCalls()).toBe(0);
  });

  it('attaches only the verified identity and continues after successful verification', async () => {
    const { app, downstreamCalls } = buildTestApp();
    verifierMock.mockResolvedValue(identity);
    const response = await request(app)
      .get('/protected')
      .set('Authorization', 'Bearer test.jwt.value');

    expect(verifierMock).toHaveBeenCalledWith('test.jwt.value');
    expect(response.status).toBe(200);
    expect(response.body.identity).toEqual(identity);
    expect(response.body.identity).not.toHaveProperty('account_type');
    expect(downstreamCalls()).toBe(1);
  });

  it.each([
    ['expired token', new ApiError(401, 'TOKEN_EXPIRED', 'Access token has expired')],
    ['invalid signature', new ApiError(401, 'INVALID_TOKEN', 'Access token is invalid')],
  ])('does not continue after verifier rejects an %s', async (_caseName, error) => {
    const { app, downstreamCalls } = buildTestApp();
    verifierMock.mockRejectedValue(error);
    const response = await request(app)
      .get('/protected')
      .set('Authorization', 'Bearer test.jwt.value');

    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe(error.code);
    expect(downstreamCalls()).toBe(0);
  });

  it('forwards JWKS infrastructure failures as 503', async () => {
    const { app, downstreamCalls } = buildTestApp();
    verifierMock.mockRejectedValue(
      new ApiError(503, 'JWKS_UNAVAILABLE', 'Token verification is temporarily unavailable'),
    );
    const response = await request(app)
      .get('/protected')
      .set('Authorization', 'Bearer test.jwt.value');

    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe('JWKS_UNAVAILABLE');
    expect(downstreamCalls()).toBe(0);
  });

  it('forwards unexpected verifier failures to centralized error handling', async () => {
    const { app, downstreamCalls } = buildTestApp();
    verifierMock.mockRejectedValue(new Error('internal verifier detail'));
    const response = await request(app)
      .get('/protected')
      .set('Authorization', 'Bearer test.jwt.value');

    expect(response.status).toBe(500);
    expect(response.body).toEqual({
      success: false,
      error: { code: 'INTERNAL_ERROR', message: 'Internal server error' },
    });
    expect(JSON.stringify(response.body)).not.toContain('internal verifier detail');
    expect(downstreamCalls()).toBe(0);
  });
});
