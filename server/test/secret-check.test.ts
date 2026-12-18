import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import app from '../src/index.js';

describe('production secret check on requests', () => {
  it.each([undefined, 'dev-secret-change-in-production'])(
    'refuses API requests in production when JWT_SECRET is %s',
    async (secret) => {
      const res = await app.fetch(new Request('https://bg.test/api/health'), {
        ...env,
        ENVIRONMENT: 'production',
        JWT_SECRET: secret,
      });
      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: 'Server misconfigured' });
    },
  );

  it('serves API requests in production with a private secret', async () => {
    const res = await app.fetch(new Request('https://bg.test/api/health'), {
      ...env,
      ENVIRONMENT: 'production',
      JWT_SECRET: 'a-private-secret-value',
    });
    expect(res.status).toBe(200);
  });
});
