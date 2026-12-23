import { sValidator } from '@hono/standard-validator';
import { Hono, type MiddlewareHandler } from 'hono';
import * as v from 'valibot';
import type { AppEnv } from '../env.js';
import { ApiError } from '../errors.js';
import { authenticate } from '../middleware/authenticate.js';
import { limitPerUser } from '../middleware/rate-limit.js';
import { rejectInvalid } from '../validation.js';
import { FriendsService } from './service.js';

const requestSchema = v.object({
  username: v.pipe(v.string(), v.trim(), v.minLength(1, 'Enter a username'), v.maxLength(30, 'No one has that username')),
});
const collectionsSchema = v.object({
  cursors: v.record(v.string(), v.pipe(v.number(), v.safeInteger('Invalid cursor'), v.minValue(0, 'Invalid cursor'))),
});
const inviteSchema = v.object({ renew: v.boolean() });

const TOO_MANY = 'Too many friend requests, try again in a minute';
const limit = limitPerUser((env) => env.FRIENDS_LIMITER, TOO_MANY);
const service = (env: AppEnv['Bindings']) => new FriendsService(env.DB);

export const friendsRoutes = new Hono<AppEnv>()
  .use(authenticate)
  // Part of every sync, so it doesn't count towards the limit.
  .post('/collections', sValidator('json', collectionsSchema, rejectInvalid), async (c) =>
    c.json({ friends: await service(c.env).collections(c.get('user').userId, c.req.valid('json').cursors) }),
  )
  .get('/scoresheets/:bggId', async (c) => {
    const raw = c.req.param('bggId');
    if (!/^[1-9]\d{0,8}$/.test(raw)) throw new ApiError('Invalid game', 400);
    return c.json({ sheets: await service(c.env).scoresheets(c.get('user').userId, Number(raw)) });
  })
  .post('/requests', limit, sValidator('json', requestSchema, rejectInvalid), async (c) => {
    await service(c.env).request(c.get('user').userId, c.req.valid('json').username);
    return c.body(null, 204);
  })
  .post('/requests/:id/accept', limit, async (c) => {
    await service(c.env).accept(c.get('user').userId, c.req.param('id'));
    return c.body(null, 204);
  })
  .post('/requests/:id/decline', limit, async (c) => {
    await service(c.env).decline(c.get('user').userId, c.req.param('id'));
    return c.body(null, 204);
  })
  .delete('/:id', limit, async (c) => {
    await service(c.env).remove(c.get('user').userId, c.req.param('id'));
    return c.body(null, 204);
  });

const limitPerAddress: MiddlewareHandler<AppEnv> = async (c, next) => {
  const { success } = await c.env.INVITES_LIMITER.limit({ key: c.req.header('cf-connecting-ip') ?? 'unknown' });
  if (!success) return c.json({ error: 'Too many attempts, try again in a minute' }, 429);
  await next();
};

export const inviteRoutes = new Hono<AppEnv>()
  .post('/', authenticate, limit, sValidator('json', inviteSchema, rejectInvalid), async (c) =>
    c.json(await service(c.env).invite(c.get('user').userId, c.req.valid('json').renew)),
  )
  // Works without a login, so someone new sees who invited them before registering.
  .get('/:token', limitPerAddress, async (c) => {
    const { username } = await service(c.env).inviter(c.req.param('token'));
    return c.json({ username });
  })
  .post('/:token/accept', authenticate, limit, async (c) => {
    await service(c.env).acceptInvite(c.get('user').userId, c.req.param('token'));
    return c.body(null, 204);
  });
