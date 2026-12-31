import { spawnSync } from 'node:child_process';

import { describe, expect, it } from 'vitest';

import { buildChildEnvironment } from './integration/childEnvironment';

describe('integration child environment isolation', () => {
  it('observes the allowlisted environment inside a spawned child process', () => {
    const temporaryVariables = {
      NODE_ENV: 'test',
      SUPABASE_URL: 'http://127.0.0.1:54321',
      SUPABASE_JWKS_URL: 'http://127.0.0.1:54321/auth/v1/.well-known/jwks.json',
      SUPABASE_JWT_ISSUER: 'http://127.0.0.1:54321/auth/v1',
      SUPABASE_JWT_AUDIENCE: 'authenticated',
      SUPABASE_PUBLISHABLE_KEY: 'local-publishable-test-value',
      SUPABASE_SERVICE_ROLE_KEY: 'sentinel-service-role-value',
      SUPABASE_SECRET_KEY: 'sentinel-supabase-secret-value',
      DATABASE_URL: 'sentinel-database-url',
      PGPASSWORD: 'sentinel-postgres-password',
      SUPABASE_DB_PASSWORD: 'sentinel-database-password',
      UNRELATED_SECRET_FOR_CHILD_TEST: 'sentinel-unrelated-secret',
    } as const;
    const names = Object.keys(temporaryVariables) as Array<keyof typeof temporaryVariables>;
    const previousValues = new Map(names.map((name) => [name, process.env[name]]));

    try {
      for (const name of names) process.env[name] = temporaryVariables[name];

      const childProgram = `
        const excluded = [
          'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_SECRET_KEY', 'DATABASE_URL',
          'PGPASSWORD', 'SUPABASE_DB_PASSWORD', 'UNRELATED_SECRET_FOR_CHILD_TEST',
        ];
        const required = [
          'NODE_ENV', 'PORT', 'SUPABASE_URL', 'SUPABASE_JWKS_URL',
          'SUPABASE_JWT_ISSUER', 'SUPABASE_JWT_AUDIENCE',
          'SUPABASE_PUBLISHABLE_KEY', 'TRIPPINITY_INTEGRATION_TESTS', 'LOG_LEVEL',
        ];
        const present = (name) => Object.prototype.hasOwnProperty.call(process.env, name);
        process.stdout.write(JSON.stringify({
          excluded: Object.fromEntries(excluded.map((name) => [name, present(name)])),
          required: Object.fromEntries(required.map((name) => [name, present(name)])),
        }));
      `;
      const child = spawnSync(process.execPath, ['-e', childProgram], {
        env: buildChildEnvironment(process.env),
        encoding: 'utf8',
        timeout: 5_000,
      });

      expect(child.error).toBeUndefined();
      expect(child.status).toBe(0);
      const observation = JSON.parse(child.stdout) as {
        excluded: Record<string, boolean>;
        required: Record<string, boolean>;
      };
      expect(Object.values(observation.excluded)).toEqual([
        false, false, false, false, false, false,
      ]);
      expect(Object.values(observation.required)).toEqual([
        true, true, true, true, true, true, true, true, true,
      ]);
    } finally {
      for (const name of names) {
        const previous = previousValues.get(name);
        if (previous === undefined) delete process.env[name];
        else process.env[name] = previous;
      }
    }
  });

  it('passes only the explicit runtime allowlist and excludes administrative credentials', () => {
    const environment = buildChildEnvironment({
      SUPABASE_URL: 'http://127.0.0.1:54321',
      SUPABASE_JWKS_URL: 'http://127.0.0.1:54321/auth/v1/.well-known/jwks.json',
      SUPABASE_JWT_ISSUER: 'http://127.0.0.1:54321/auth/v1',
      SUPABASE_JWT_AUDIENCE: 'authenticated',
      SUPABASE_PUBLISHABLE_KEY: 'local-publishable-test-value',
      SUPABASE_SECRET_KEY: 'must-not-be-inherited',
      SUPABASE_SERVICE_ROLE_KEY: 'must-not-be-inherited',
      DATABASE_URL: 'must-not-be-inherited',
      PGPASSWORD: 'must-not-be-inherited',
      UNRELATED_SECRET: 'must-not-be-inherited',
    });

    expect(environment).toEqual({
      NODE_ENV: 'test',
      PORT: '5000',
      SUPABASE_URL: 'http://127.0.0.1:54321',
      SUPABASE_JWKS_URL: 'http://127.0.0.1:54321/auth/v1/.well-known/jwks.json',
      SUPABASE_JWT_ISSUER: 'http://127.0.0.1:54321/auth/v1',
      SUPABASE_JWT_AUDIENCE: 'authenticated',
      SUPABASE_PUBLISHABLE_KEY: 'local-publishable-test-value',
      TRIPPINITY_INTEGRATION_TESTS: '1',
      LOG_LEVEL: 'silent',
    });
    expect(environment).not.toHaveProperty('SUPABASE_SECRET_KEY');
    expect(environment).not.toHaveProperty('SUPABASE_SERVICE_ROLE_KEY');
    expect(environment).not.toHaveProperty('DATABASE_URL');
    expect(environment).not.toHaveProperty('PGPASSWORD');
    expect(environment).not.toHaveProperty('UNRELATED_SECRET');
  });

  it('rejects remote or aliased origins for child backend overrides', () => {
    const parent = {
      SUPABASE_URL: 'http://127.0.0.1:54321',
      SUPABASE_JWKS_URL: 'http://127.0.0.1:54321/auth/v1/.well-known/jwks.json',
      SUPABASE_JWT_ISSUER: 'http://127.0.0.1:54321/auth/v1',
      SUPABASE_JWT_AUDIENCE: 'authenticated',
      SUPABASE_PUBLISHABLE_KEY: 'local-publishable-test-value',
    };

    expect(() => buildChildEnvironment(parent, { SUPABASE_URL: 'https://hosted.example' })).toThrow(
      'Integration child SUPABASE_URL must remain on loopback HTTP',
    );
    expect(() => buildChildEnvironment(parent, { SUPABASE_JWKS_URL: 'http://localhost:54321/jwks' })).toThrow(
      'Integration child SUPABASE_JWKS_URL must remain on loopback HTTP',
    );
  });

  it('rejects a service-role value supplied as the child publishable key', () => {
    const parent = {
      SUPABASE_URL: 'http://127.0.0.1:54321',
      SUPABASE_JWKS_URL: 'http://127.0.0.1:54321/auth/v1/.well-known/jwks.json',
      SUPABASE_JWT_ISSUER: 'http://127.0.0.1:54321/auth/v1',
      SUPABASE_JWT_AUDIENCE: 'authenticated',
      SUPABASE_PUBLISHABLE_KEY: 'sb_secret_test-only-invalid-key',
    };

    expect(() => buildChildEnvironment(parent)).toThrow(
      'Integration child requires a local publishable key',
    );
  });
});
