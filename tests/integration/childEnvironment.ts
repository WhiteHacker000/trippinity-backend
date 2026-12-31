const localSupabaseOrigin = 'http://127.0.0.1:54321';

function assertLoopbackHttp(name: string, value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`Invalid local integration environment variable: ${name}`);
  }
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.username || url.password) {
    throw new Error(`Integration child ${name} must remain on loopback HTTP`);
  }
  return value;
}

function required(parent: NodeJS.ProcessEnv, name: string): string {
  const value = parent[name];
  if (!value) throw new Error(`Integration child environment is missing ${name}`);
  return value;
}

export function isServiceRoleKey(value: string): boolean {
  if (value.startsWith('sb_secret_')) return true;
  if (value.split('.').length !== 3) return false;

  try {
    const payloadSegment = value.split('.')[1];
    if (!payloadSegment) return false;
    const payload = JSON.parse(Buffer.from(payloadSegment, 'base64url').toString('utf8')) as {
      role?: unknown;
    };
    return payload.role === 'service_role';
  } catch {
    return false;
  }
}

export function buildChildEnvironment(
  parent: NodeJS.ProcessEnv,
  overrides: { SUPABASE_URL?: string; SUPABASE_JWKS_URL?: string } = {},
): NodeJS.ProcessEnv {
  const supabaseUrl = assertLoopbackHttp(
    'SUPABASE_URL',
    overrides.SUPABASE_URL ?? required(parent, 'SUPABASE_URL'),
  );
  const jwksUrl = assertLoopbackHttp(
    'SUPABASE_JWKS_URL',
    overrides.SUPABASE_JWKS_URL ?? required(parent, 'SUPABASE_JWKS_URL'),
  );
  const issuer = required(parent, 'SUPABASE_JWT_ISSUER');
  if (issuer !== `${localSupabaseOrigin}/auth/v1`) {
    throw new Error('Integration child issuer must match the local Auth endpoint');
  }
  const audience = required(parent, 'SUPABASE_JWT_AUDIENCE');
  if (audience !== 'authenticated') {
    throw new Error('Integration child audience must be authenticated');
  }
  const publishableKey = required(parent, 'SUPABASE_PUBLISHABLE_KEY');
  if (publishableKey === 'test-publishable-key' || isServiceRoleKey(publishableKey)) {
    throw new Error('Integration child requires a local publishable key');
  }

  return {
    NODE_ENV: 'test',
    PORT: '5000',
    SUPABASE_URL: supabaseUrl,
    SUPABASE_JWKS_URL: jwksUrl,
    SUPABASE_JWT_ISSUER: issuer,
    SUPABASE_JWT_AUDIENCE: audience,
    SUPABASE_PUBLISHABLE_KEY: publishableKey,
    TRIPPINITY_INTEGRATION_TESTS: '1',
    LOG_LEVEL: 'silent',
  };
}
