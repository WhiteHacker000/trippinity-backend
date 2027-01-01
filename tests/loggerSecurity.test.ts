import { Writable } from 'node:stream';

import pino from 'pino';
import { describe, expect, it } from 'vitest';

import { sensitiveLogRedactionPaths } from '../src/config/logger';

describe('sensitive logging redaction', () => {
  it('redacts credentials, tokens, cookies, and API keys using the production paths', () => {
    const output: string[] = [];
    const destination = new Writable({
      write(chunk: Buffer, _encoding, callback) {
        output.push(chunk.toString());
        callback();
      },
    });
    const testLogger = pino({
      level: 'info',
      redact: { paths: [...sensitiveLogRedactionPaths], censor: '[REDACTED]' },
    }, destination);

    testLogger.info({
      req: {
        headers: {
          authorization: 'synthetic-bearer-value',
          cookie: 'synthetic-cookie-value',
          apikey: 'synthetic-api-key',
        },
        body: {
          password: 'synthetic-password',
          access_token: 'synthetic-access-token',
          refresh_token: 'synthetic-refresh-token',
        },
      },
      secret: 'synthetic-secret',
    });

    const serialized = output.join('');
    expect(serialized).toContain('[REDACTED]');
    for (const sensitiveValue of [
      'synthetic-bearer-value',
      'synthetic-cookie-value',
      'synthetic-api-key',
      'synthetic-password',
      'synthetic-access-token',
      'synthetic-refresh-token',
      'synthetic-secret',
    ]) {
      expect(serialized).not.toContain(sensitiveValue);
    }
    destination.end();
  });
});
