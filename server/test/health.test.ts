import { expect, it } from 'vitest';
import { api } from './helpers.js';

it('GET /api/health returns ok', async () => {
  const res = await api('/api/health');
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ status: 'ok' });
});

it('unknown API path returns JSON 404', async () => {
  const res = await api('/api/nope');
  expect(res.status).toBe(404);
  expect(await res.json()).toEqual({ error: 'Not found' });
});
