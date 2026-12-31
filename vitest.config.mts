import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    exclude: ['tests/integration/**'],
    globals: false,
    env: {
      NODE_ENV: 'test',
      PORT: '5000',
      FRONTEND_URL: 'http://localhost:8080',
      FRONTEND_URLS:
        'http://localhost:8080,http://localhost:5173,https://trippinity.vercel.app',
      SUPABASE_PUBLISHABLE_KEY: 'test-publishable-key',
      LOG_LEVEL: 'silent',
    },
  },
});
