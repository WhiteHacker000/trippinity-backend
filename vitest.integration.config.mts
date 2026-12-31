import { defineConfig } from 'vitest/config';

const localSupabaseUrl = 'http://127.0.0.1:54321';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/integration/**/*.integration.test.ts'],
    setupFiles: ['tests/integration/setup.ts'],
    globals: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
    env: {
      NODE_ENV: 'test',
      SUPABASE_URL: localSupabaseUrl,
      SUPABASE_JWKS_URL: `${localSupabaseUrl}/auth/v1/.well-known/jwks.json`,
      SUPABASE_JWT_ISSUER: `${localSupabaseUrl}/auth/v1`,
      SUPABASE_JWT_AUDIENCE: 'authenticated',
      LOG_LEVEL: 'silent',
    },
  },
});
