import { sValidator } from '@hono/standard-validator';
import { Hono, type MiddlewareHandler } from 'hono';
import * as v from 'valibot';
import { bggClient } from '../bgg/client.js';
import type { AppEnv } from '../env.js';
import { ApiError } from '../errors.js';
import { authenticate } from '../middleware/authenticate.js';
import { rejectInvalid } from '../validation.js';
import { GamesService } from './service.js';
import { getGames } from './store.js';

const MAX_IDS = 50;
/** One BGG request's worth. */
const MAX_LOAD_IDS = 20;

const LOAD_MESSAGE = `ids needs 1 to ${MAX_LOAD_IDS} game ids`;
const loadSchema = v.object({
  ids: v.pipe(
    v.array(v.pipe(v.number(LOAD_MESSAGE), v.safeInteger(LOAD_MESSAGE), v.minValue(1, LOAD_MESSAGE)), LOAD_MESSAGE),
    v.minLength(1, LOAD_MESSAGE),
    v.maxLength(MAX_LOAD_IDS, LOAD_MESSAGE),
  ),
});

const rateLimit: MiddlewareHandler<AppEnv> = async (c, next) => {
  const { success } = await c.env.GAMES_LIMITER.limit({ key: c.get('user').userId });
  if (!success) return c.json({ error: 'Too many searches, try again in a minute' }, 429);
  await next();
};

export const gamesRoutes = new Hono<AppEnv>()
  .use(authenticate)
  .get('/search', rateLimit, async (c) => {
    const q = (c.req.query('q') ?? '').trim();
    if (q.length < 2) throw new ApiError('Search needs at least 2 characters', 400);
    return c.json(await new GamesService(c.env.DB, bggClient(c.env)).search(q));
  })
  .post('/load', rateLimit, sValidator('json', loadSchema, rejectInvalid), async (c) => {
    const { ids } = c.req.valid('json');
    return c.json({ games: await new GamesService(c.env.DB, bggClient(c.env)).loadGames(ids) });
  })
  .get('/:bggId', async (c) => {
    const raw = c.req.param('bggId');
    const bggId = Number(raw);
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(bggId) || bggId < 1) throw new ApiError('Invalid game id', 400);
    return c.json({ game: await new GamesService(c.env.DB, bggClient(c.env)).getGame(bggId) });
  })
  .get('/', async (c) => {
    const parts = (c.req.query('ids') ?? '').split(',');
    const ids = parts.map((p) => (/^\d+$/.test(p) ? Number(p) : NaN));
    if (ids.length < 1 || ids.length > MAX_IDS || ids.some((id) => !Number.isSafeInteger(id) || id < 1)) {
      throw new ApiError(`ids needs 1 to ${MAX_IDS} game ids`, 400);
    }
    return c.json({ games: await getGames(c.env.DB, ids) });
  });
