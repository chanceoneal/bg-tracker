import { Hono } from 'hono';
import { BggClient } from '../bgg/client.js';
import type { AppEnv } from '../env.js';
import { ApiError } from '../errors.js';
import { authenticate } from '../middleware/authenticate.js';
import { GamesService } from './service.js';

const MAX_IDS = 50;

export const gamesRoutes = new Hono<AppEnv>()
  .use(authenticate)
  .get('/:bggId', async (c) => {
    const raw = c.req.param('bggId');
    const bggId = Number(raw);
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(bggId) || bggId < 1) throw new ApiError('Invalid game id', 400);
    const bgg = new BggClient(c.env.BGG_TOKEN, Number(c.env.BGG_RETRY_DELAY_MS ?? 2000));
    return c.json({ game: await new GamesService(c.env.DB, bgg).getGame(bggId) });
  })
  .get('/', async (c) => {
    const parts = (c.req.query('ids') ?? '').split(',');
    const ids = parts.map((p) => (/^\d+$/.test(p) ? Number(p) : NaN));
    if (ids.length < 1 || ids.length > MAX_IDS || ids.some((id) => !Number.isSafeInteger(id) || id < 1)) {
      throw new ApiError(`ids needs 1 to ${MAX_IDS} game ids`, 400);
    }
    const bgg = new BggClient(c.env.BGG_TOKEN, Number(c.env.BGG_RETRY_DELAY_MS ?? 2000));
    return c.json({ games: await new GamesService(c.env.DB, bgg).getCached(ids) });
  });
