import { sValidator } from '@hono/standard-validator';
import { Hono } from 'hono';
import * as v from 'valibot';
import type { AppEnv } from '../env.js';
import { authenticate } from '../middleware/authenticate.js';
import { rejectInvalid } from '../validation.js';
import { ApiError } from '../errors.js';
import { pull, push } from './service.js';

const MAX_MUTATIONS = 100;

const pushSchema = v.object({
  mutations: v.pipe(
    v.array(
      v.object({
        mutationId: v.pipe(v.string(), v.minLength(1, 'mutationId is required')),
        table: v.string(),
        op: v.picklist(['upsert', 'delete'], 'op must be upsert or delete'),
        record: v.looseObject({ id: v.pipe(v.string(), v.minLength(1, 'record.id is required')) }),
      }),
      'mutations must be a list',
    ),
    v.minLength(1, 'Send at least one mutation'),
    v.maxLength(MAX_MUTATIONS, `Send at most ${MAX_MUTATIONS} mutations at a time`),
  ),
});

export const syncRoutes = new Hono<AppEnv>()
  .use(authenticate)
  .post('/push', sValidator('json', pushSchema, rejectInvalid), async (c) => {
    const { mutations } = c.req.valid('json');
    return c.json({ results: await push(c.env.DB, c.get('user').userId, mutations) });
  })
  .get('/pull', async (c) => {
    const raw = c.req.query('since') ?? '';
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw))) throw new ApiError('Invalid cursor', 400);
    return c.json(await pull(c.env.DB, c.get('user').userId, Number(raw)));
  });
