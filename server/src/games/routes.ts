import { Hono, type MiddlewareHandler } from 'hono';
import { BggClient } from '../bgg/client.js';
import type { AppEnv, Env } from '../env.js';
import { ApiError } from '../errors.js';
import { authenticate } from '../middleware/authenticate.js';
import { GamesService } from './service.js';
import { getGames } from './store.js';

const MAX_IDS = 50;

function bggClient(env: Env): BggClient {
  return new BggClient(env.BGG_TOKEN, Number(env.BGG_RETRY_DELAY_MS ?? 2000));
}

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
