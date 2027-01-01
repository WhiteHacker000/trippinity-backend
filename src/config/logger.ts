import pino from 'pino';

import { env } from './env';

export const sensitiveLogRedactionPaths = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers.apikey',
  'req.headers["proxy-authorization"]',
  'req.headers["x-supabase-api-key"]',
  'req.headers["x-api-key"]',
  'password',
  'token',
  'access_token',
  'refresh_token',
  'secret',
  'api_key',
  'apiKey',
  'apikey',
  'service_role_key',
  'serviceRoleKey',
  'req.body.password',
  'req.body.token',
  'req.body.access_token',
  'req.body.refresh_token',
  '*.password',
  '*.token',
  '*.access_token',
  '*.refresh_token',
  '*.apikey',
  '*.authorization',
  '*.cookie',
  '*.secret',
  '*.apiKey',
] as const;

export const logger = pino({
  level: env.LOG_LEVEL,
  base: { env: env.NODE_ENV },
  timestamp: pino.stdTimeFunctions.isoTime,
  redact: {
    paths: [...sensitiveLogRedactionPaths],
    censor: '[REDACTED]',
  },
});
