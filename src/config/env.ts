import { config as loadEnvFile } from 'dotenv';
import { z } from 'zod';
import { formatZodIssue } from '../utils/zodValidation';

loadEnvFile();

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(5000),
  FRONTEND_URL: z.string().url().default('http://localhost:8080'),
  FRONTEND_URLS: z
    .string()
    .default(
      'http://localhost:8080,http://localhost:5173,https://trippinity.vercel.app',
    ),
  LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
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

const frontendOrigins = parseOrigins(raw.FRONTEND_URL, raw.FRONTEND_URLS);

export const env = {
  NODE_ENV: raw.NODE_ENV,
  PORT: raw.PORT,
  LOG_LEVEL: raw.LOG_LEVEL,
  FRONTEND_URL: raw.FRONTEND_URL,
  FRONTEND_ORIGINS: frontendOrigins,
  isProduction: raw.NODE_ENV === 'production',
  isTest: raw.NODE_ENV === 'test',
} as const;

export type Env = typeof env;
