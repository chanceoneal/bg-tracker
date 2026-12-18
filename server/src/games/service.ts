import type { BggClient } from '../bgg/client.js';
import { ApiError } from '../errors.js';
import { getGames, upsertGames } from './store.js';
import type { Game } from './types.js';

const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export class GamesService {
  constructor(
    private db: D1Database,
    private bgg: BggClient,
    private now: () => Date = () => new Date(),
  ) {}

  /** Serves from D1, fetching from BGG first when the game is missing or older than 30 days. */
  async getGame(bggId: number): Promise<Game> {
    const [cached] = await getGames(this.db, [bggId]);
    if (cached && Date.parse(cached.fetchedAt) > this.now().getTime() - MAX_AGE_MS) return cached;
    await upsertGames(this.db, await this.bgg.things([bggId]), this.now().toISOString());
    const [fresh] = await getGames(this.db, [bggId]);
    if (!fresh) throw new ApiError('Game not found', 404);
    return fresh;
  }

  getCached(ids: number[]): Promise<Game[]> {
    return getGames(this.db, ids);
  }
}
