import { describe, expect, it } from 'vitest';

import { envSchema } from '../src/config/env';

function productionConfig(frontendUrl: string) {
  return {
    NODE_ENV: 'production',
    FRONTEND_URL: frontendUrl,
    FRONTEND_URLS: '',
    SUPABASE_URL: 'https://supabase.example.test',
    SUPABASE_JWKS_URL: 'https://supabase.example.test/auth/v1/.well-known/jwks.json',
    SUPABASE_JWT_ISSUER: 'https://supabase.example.test/auth/v1',
    SUPABASE_PUBLISHABLE_KEY: 'synthetic-test-publishable-key',
    SUPABASE_JWT_AUDIENCE: 'authenticated',
  };
}

describe('production environment security', () => {
  it('rejects non-HTTPS browser origins in production', () => {
    const parsed = envSchema.safeParse(productionConfig('http://localhost:8080'));
    expect(parsed.success).toBe(false);
  });

  it('rejects frontend URLs containing paths instead of exact origins', () => {
    const parsed = envSchema.safeParse(productionConfig('https://frontend.example.test/path'));
    expect(parsed.success).toBe(false);
  });

  it('requires the primary production origin to be explicitly configured', () => {
    const parsed = envSchema.safeParse({
      ...productionConfig('https://frontend.example.test'),
      FRONTEND_URL: undefined,
    });
    expect(parsed.success).toBe(false);
  });

  it('accepts configured HTTPS production origins', () => {
    const parsed = envSchema.safeParse(productionConfig('https://frontend.example.test'));
    expect(parsed.success).toBe(true);
  });
});
