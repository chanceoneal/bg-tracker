import { sValidator } from '@hono/standard-validator';
import { Hono, type MiddlewareHandler } from 'hono';
import * as v from 'valibot';
import { bggClient } from '../bgg/client.js';
import type { AppEnv } from '../env.js';
import { authenticate } from '../middleware/authenticate.js';
import { rejectInvalid } from '../validation.js';
import { CollectionService } from './service.js';

const USERNAME_MESSAGE = 'Username needs 1 to 50 characters';
const previewSchema = v.object(
  {
    username: v.pipe(
      v.string(USERNAME_MESSAGE),
      v.trim(),
      v.minLength(1, USERNAME_MESSAGE),
      v.maxLength(50, USERNAME_MESSAGE),
    ),
  },
  USERNAME_MESSAGE,
);

const rateLimit: MiddlewareHandler<AppEnv> = async (c, next) => {
  const { success } = await c.env.COLLECTION_LIMITER.limit({ key: c.get('user').userId });
  if (!success) return c.json({ error: 'Too many imports, try again in a minute' }, 429);
  await next();
};

export const collectionRoutes = new Hono<AppEnv>()
  .use(authenticate)
  .post('/import-preview', rateLimit, sValidator('json', previewSchema, rejectInvalid), async (c) => {
    const { username } = c.req.valid('json');
    const preview = await new CollectionService(c.env.DB, bggClient(c.env)).preview(c.get('user').userId, username);
    return preview === 'preparing' ? c.json({ status: 'preparing' }, 202) : c.json(preview);
  });
