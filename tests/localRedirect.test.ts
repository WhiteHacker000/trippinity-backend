import { createServer, type Server } from 'node:http';
import { createServer as createTcpServer, type Server as TcpServer } from 'node:net';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { createProfileService } from '../src/services/profileService';
import { fetchLocalSupabase } from './integration/localSupabaseFetch';

async function listenHttp(server: Server): Promise<string> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Test HTTP server failed to bind');
  return `http://127.0.0.1:${address.port}`;
}

async function listenTcp(server: TcpServer): Promise<string> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Test TCP server failed to bind');
  return `https://127.0.0.1:${address.port}`;
}

async function close(server: Server | TcpServer): Promise<void> {
  if (!server.listening) return;
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

interface ControlledRequest {
  readonly url: string;
  readonly redirect: string | undefined;
  readonly authorization: string | null;
  readonly apikey: string | null;
  readonly body: string | undefined;
}

function createExternalRedirectTransport(sourceUrl: string) {
  const sourceRequests: ControlledRequest[] = [];
  const externalDestinationRequests: ControlledRequest[] = [];
  const redirectResponses: Response[] = [];

  const controlledFetch: typeof fetch = async (input, init) => {
    const requestUrl = new URL(input instanceof Request ? input.url : String(input));
    const headers = new Headers(init?.headers);
    const request: ControlledRequest = {
      url: requestUrl.href,
      redirect: init?.redirect,
      authorization: headers.get('authorization'),
      apikey: headers.get('apikey'),
      body: typeof init?.body === 'string' ? init.body : undefined,
    };

    if (requestUrl.href === sourceUrl) {
      sourceRequests.push(request);
      const redirectResponse = new Response(null, {
        status: 302,
        headers: { Location: 'https://example.com/redirect-target' },
      });
      redirectResponses.push(redirectResponse);

      const isRedirect = redirectResponse.status >= 300 && redirectResponse.status < 400;
      if (isRedirect && init?.redirect === 'error') {
        throw new TypeError('fetch failed');
      }

      if (isRedirect && (init?.redirect === 'follow' || init?.redirect === undefined)) {
        const location = redirectResponse.headers.get('location');
        if (!location) return redirectResponse;
        const parsedDestination = new URL(location, requestUrl);
        return controlledFetch(parsedDestination, init);
      }

      return redirectResponse;
    }

    externalDestinationRequests.push(request);
    return new Response('controlled external destination', { status: 200 });
  };

  return { controlledFetch, externalDestinationRequests, redirectResponses, sourceRequests };
}

describe('strict local Supabase redirect handling', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('rejects an initial non-loopback or HTTPS target before making a request', () => {
    expect(() => fetchLocalSupabase('https://hosted.example/rest/v1/profiles')).toThrow(
      'Integration HTTP requests must target local Supabase loopback',
    );
    expect(() => fetchLocalSupabase('http://localhost:54321/rest/v1/profiles')).toThrow(
      'Integration HTTP requests must target local Supabase loopback',
    );
  });

  it.each([301, 302, 303, 307, 308])(
    'does not follow HTTP %i to another loopback origin or forward request credentials/body',
    async (status) => {
      let destinationRequests = 0;
      let sourceBody = '';
      let sourceAuthorization: string | undefined;
      const destination = createServer((req, res) => {
        destinationRequests += 1;
        req.resume();
        res.writeHead(204).end();
      });
      const destinationUrl = await listenHttp(destination);
      const source = createServer((req, res) => {
        sourceAuthorization = req.headers.authorization;
        req.setEncoding('utf8');
        req.on('data', (chunk: string) => { sourceBody += chunk; });
        req.on('end', () => {
          res.writeHead(status, { Location: `${destinationUrl}/capture` }).end();
        });
      });
      const sourceUrl = await listenHttp(source);

      try {
        await expect(fetchLocalSupabase(`${sourceUrl}/auth/v1/signup`, {
          method: 'POST',
          headers: {
            apikey: 'publishable-test-only',
            Authorization: 'Bearer integration-test-token',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ email: 'test@example.invalid', password: 'test-only-password' }),
        })).rejects.toThrow();

        expect(sourceAuthorization).toBe('Bearer integration-test-token');
        expect(sourceBody).toContain('test-only-password');
        expect(destinationRequests).toBe(0);
      } finally {
        await close(source);
        await close(destination);
      }
    },
  );

  it('rejects a redirect to a cross-origin HTTPS sink without opening a connection', async () => {
    let destinationConnections = 0;
    const destination = createTcpServer((socket) => {
      destinationConnections += 1;
      socket.destroy();
    });
    const destinationUrl = await listenTcp(destination);
    const source = createServer((_req, res) => {
      res.writeHead(307, { Location: `${destinationUrl}/capture` }).end();
    });
    const sourceUrl = await listenHttp(source);

    try {
      await expect(fetchLocalSupabase(`${sourceUrl}/auth/v1/signup`, {
        method: 'POST',
        headers: { apikey: 'publishable-test-only' },
        body: 'credential-bearing test body',
      })).rejects.toThrow();
      expect(destinationConnections).toBe(0);
    } finally {
      await close(source);
      await close(destination);
    }
  });

  it('rejects an external HTTPS redirect before external dispatch in error mode', async () => {
    const sourceUrl = 'http://127.0.0.1:54321/auth/v1/signup';
    const externalUrl = 'https://example.com/redirect-target';
    const transport = createExternalRedirectTransport(sourceUrl);
    vi.stubGlobal('fetch', transport.controlledFetch);

    await expect(fetchLocalSupabase(sourceUrl, {
      method: 'POST',
      headers: {
        apikey: 'publishable-test-only',
        Authorization: 'Bearer external-redirect-test-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ email: 'external-redirect@example.invalid', password: 'test-only-password' }),
    })).rejects.toThrow('fetch failed');

    expect(globalThis.fetch).toBe(transport.controlledFetch);
    expect(transport.sourceRequests).toHaveLength(1);
    expect(transport.sourceRequests[0]).toEqual({
      url: new URL(sourceUrl).href,
      redirect: 'error',
      authorization: 'Bearer external-redirect-test-token',
      apikey: 'publishable-test-only',
      body: JSON.stringify({
        email: 'external-redirect@example.invalid',
        password: 'test-only-password',
      }),
    });
    expect(transport.redirectResponses).toHaveLength(1);
    expect(transport.redirectResponses[0]?.status).toBe(302);
    const location = transport.redirectResponses[0]?.headers.get('location');
    expect(location).toBe(externalUrl);
    expect(new URL(location ?? '').href).toBe(externalUrl);
    expect(transport.externalDestinationRequests).toHaveLength(0);
  });

  it('follows the parsed external Location only in follow mode through the controlled transport', async () => {
    const sourceUrl = 'http://127.0.0.1:54321/auth/v1/signup';
    const transport = createExternalRedirectTransport(sourceUrl);
    vi.stubGlobal('fetch', transport.controlledFetch);

    const response = await globalThis.fetch(sourceUrl, {
      method: 'POST',
      redirect: 'follow',
      headers: {
        apikey: 'publishable-test-only',
        Authorization: 'Bearer follow-mode-test-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ email: 'follow-mode@example.invalid', password: 'follow-test-password' }),
    });

    expect(response.status).toBe(200);
    expect(globalThis.fetch).toBe(transport.controlledFetch);
    expect(transport.sourceRequests).toHaveLength(1);
    expect(transport.sourceRequests[0]?.redirect).toBe('follow');
    expect(transport.redirectResponses).toHaveLength(1);
    const location = transport.redirectResponses[0]?.headers.get('location');
    expect(location).toBe('https://example.com/redirect-target');
    const parsedDestination = new URL(location ?? '', sourceUrl).href;

    expect(transport.externalDestinationRequests).toHaveLength(1);
    expect(transport.externalDestinationRequests[0]?.url).toBe(parsedDestination);
    expect(transport.externalDestinationRequests[0]?.authorization).toBe(
      'Bearer follow-mode-test-token',
    );
    expect(transport.externalDestinationRequests[0]?.body).toBe(
      JSON.stringify({ email: 'follow-mode@example.invalid', password: 'follow-test-password' }),
    );
  });

  it('maps a local PostgREST redirect to the existing safe profile infrastructure error', async () => {
    let destinationRequests = 0;
    let forwardedAuthorization: string | undefined;
    const destination = createServer((req, res) => {
      destinationRequests += 1;
      req.resume();
      res.writeHead(204).end();
    });
    const destinationUrl = await listenHttp(destination);
    const source = createServer((req, res) => {
      forwardedAuthorization = req.headers.authorization;
      res.writeHead(307, { Location: `${destinationUrl}/rest/v1/profiles` }).end();
    });
    const sourceUrl = await listenHttp(source);

    try {
      const service = createProfileService({
        supabaseUrl: sourceUrl,
        publishableKey: 'publishable-test-only',
      });
      await expect(service(
        '7be6f18e-8d45-4d13-b8c0-a9434890827f',
        'verified-user-test-token',
      )).rejects.toMatchObject({
        statusCode: 503,
        code: 'PROFILE_SERVICE_UNAVAILABLE',
        message: 'Profile information is temporarily unavailable',
      });
      expect(forwardedAuthorization).toBe('Bearer verified-user-test-token');
      expect(destinationRequests).toBe(0);
    } finally {
      await close(source);
      await close(destination);
    }
  });
});
