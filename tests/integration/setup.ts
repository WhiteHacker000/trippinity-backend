import { isServiceRoleKey } from './childEnvironment';

const localSupabaseUrl = 'http://127.0.0.1:54321';

if (process.env.TRIPPINITY_INTEGRATION_TESTS !== '1') {
  throw new Error('Integration tests require TRIPPINITY_INTEGRATION_TESTS=1');
}

const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY;
if (!publishableKey || publishableKey === 'test-publishable-key' || isServiceRoleKey(publishableKey)) {
  throw new Error('A local Supabase publishable key is required for integration tests');
}

for (const administrativeVariable of [
  'SUPABASE_SECRET_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'DATABASE_URL',
  'PGPASSWORD',
]) {
  delete process.env[administrativeVariable];
}

if (
  process.env.SUPABASE_URL !== localSupabaseUrl ||
  process.env.SUPABASE_JWKS_URL !== `${localSupabaseUrl}/auth/v1/.well-known/jwks.json` ||
  process.env.SUPABASE_JWT_ISSUER !== `${localSupabaseUrl}/auth/v1` ||
  process.env.SUPABASE_JWT_AUDIENCE !== 'authenticated'
) {
  throw new Error('Integration tests are restricted to the configured local Supabase endpoints');
}
