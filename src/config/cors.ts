import cors, { type CorsOptions } from 'cors';

import { ApiError } from '../utils/ApiError';
import { env } from './env';

const allowedOrigins = new Set(env.FRONTEND_ORIGINS);

export const corsOptions: CorsOptions = {
  origin(origin, callback) {
    // Non-browser clients (curl, server-to-server, health checks) send no Origin.
    if (!origin) {
      callback(null, true);
      return;
    }

    if (allowedOrigins.has(origin)) {
      callback(null, true);
      return;
    }

    callback(new ApiError(403, 'CORS_NOT_ALLOWED', `Origin not allowed: ${origin}`));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  exposedHeaders: ['X-Request-Id'],
  optionsSuccessStatus: 204,
};

export const corsMiddleware = cors(corsOptions);

export { allowedOrigins };