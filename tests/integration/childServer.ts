import { buildChildEnvironment } from './childEnvironment';

if (process.env.TRIPPINITY_INTEGRATION_TESTS !== '1') {
  throw new Error('Integration helper requires explicit opt-in');
}

// Validate child configuration before importing application modules that bind
// their Supabase clients to environment values.
async function start(): Promise<void> {
  buildChildEnvironment(process.env);
  const { createApp } = await import('../../src/app.js');
  const server = createApp().listen(0, '127.0.0.1', () => {
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Isolated integration server did not bind to loopback');
    }
    process.stdout.write(`READY:${address.port}\n`);
  });

  process.on('SIGTERM', () => {
    server.close(() => process.exit(0));
  });
}

void start().catch(() => {
  process.exitCode = 1;
});
