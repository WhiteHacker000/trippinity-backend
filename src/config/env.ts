import { isIP } from 'node:net';

import { config as loadEnvFile } from 'dotenv';
import { z } from 'zod';
import { formatZodIssue } from '../utils/zodValidation';

loadEnvFile();

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(5000),
  FRONTEND_URL: z.string().url().default('http://localhost:8080'),
  FRONTEND_URLS: z.string().default(''),
  LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
  SUPABASE_URL: z.string().url().default('http://127.0.0.1:54321'),
  SUPABASE_PUBLISHABLE_KEY: z.string().min(1),
  SUPABASE_JWKS_URL: z
    .string()
    .url()
    .default('http://127.0.0.1:54321/auth/v1/.well-known/jwks.json'),
  SUPABASE_JWT_ISSUER: z.string().url().default('http://127.0.0.1:54321/auth/v1'),
  SUPABASE_JWT_AUDIENCE: z.string().min(1).default('authenticated'),
}).superRefine((value, ctx) => {
  for (const key of ['SUPABASE_URL', 'SUPABASE_JWKS_URL', 'SUPABASE_JWT_ISSUER'] as const) {
    const url = new URL(value[key]);
    const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    const ipVersion = isIP(hostname);
    const isLoopback =
      hostname === 'localhost' ||
      (ipVersion === 4 && hostname.startsWith('127.')) ||
      (ipVersion === 6 && hostname === '::1');
    const isLocalDevelopmentHttp =
      value.NODE_ENV !== 'production' && url.protocol === 'http:' && isLoopback;

    if ((url.protocol !== 'https:' && !isLocalDevelopmentHttp) || url.username || url.password) {
      ctx.addIssue({
        code: 'custom',
        path: [key],
        message: `${key} must use HTTPS except for loopback development addresses and must not contain credentials`,
      });
    }
  }

  for (const origin of [value.FRONTEND_URL, ...value.FRONTEND_URLS.split(',')]) {
    if (origin.trim().length === 0) continue;
    try {
      const url = new URL(origin.trim());
      const localHttpOrigin = value.NODE_ENV !== 'production' &&
        url.protocol === 'http:' &&
        (url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]');
      if (
        url.origin !== origin.trim() ||
        url.username.length > 0 ||
        url.password.length > 0 ||
        (url.protocol !== 'https:' && !localHttpOrigin)
      ) {
        throw new Error('invalid origin');
      }
    } catch {
      ctx.addIssue({
        code: 'custom',
        path: ['FRONTEND_URL'],
        message: 'Frontend values must be exact origins; production origins must use HTTPS',
      });
      break;
    }
  }

});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const issues = parsed.error.issues
    .map((issue) => {
      let input: unknown = process.env;
      for (const segment of issue.path) {
        if (input === null || input === undefined) break;
        input = (input as Record<PropertyKey, unknown>)[segment];
      }
      return `  - ${issue.path.join('.') || '(root)'}: ${formatZodIssue(issue, input)}`;
    })
    .join('\n');
  // eslint-disable-next-line no-console
  console.error(`Invalid environment configuration:\n${issues}`);
  process.exit(1);
}

const raw = parsed.data;

function parseOrigins(single: string, csv: string): string[] {
  const values = [single, ...csv.split(',')]
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
  return Array.from(new Set(values));
}

const frontendOrigins = parseOrigins(
  raw.FRONTEND_URL,
  raw.FRONTEND_URLS || (raw.NODE_ENV === 'production'
    ? ''
    : 'http://localhost:8080,http://localhost:5173'),
);

export const env = {
  NODE_ENV: raw.NODE_ENV,
  PORT: raw.PORT,
  LOG_LEVEL: raw.LOG_LEVEL,
  FRONTEND_URL: raw.FRONTEND_URL,
  FRONTEND_ORIGINS: frontendOrigins,
  SUPABASE_URL: raw.SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY: raw.SUPABASE_PUBLISHABLE_KEY,
  SUPABASE_JWKS_URL: raw.SUPABASE_JWKS_URL,
  SUPABASE_JWT_ISSUER: raw.SUPABASE_JWT_ISSUER,
  SUPABASE_JWT_AUDIENCE: raw.SUPABASE_JWT_AUDIENCE,
  isProduction: raw.NODE_ENV === 'production',
  isTest: raw.NODE_ENV === 'test',
} as const;

export type Env = typeof env;
