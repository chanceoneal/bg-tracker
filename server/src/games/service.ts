import type { BggClient } from '../bgg/client.js';
import { ApiError } from '../errors.js';
import { getGames, upsertGames } from './store.js';
import type { Game } from './types.js';

const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_SEARCH_IDS = 20;
const SEARCH_CACHE_SECONDS = 24 * 60 * 60;

export type SearchResult = { base: Game[]; expansions: Game[] };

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

  /** The games in the order asked. Missing and old ones are fetched from BGG first; those it doesn't know are left out. */
  async loadGames(bggIds: number[]): Promise<Game[]> {
    const ids = [...new Set(bggIds)];
    const threshold = this.now().getTime() - MAX_AGE_MS;
    let stored = new Map((await getGames(this.db, ids)).map((g) => [g.bggId, g]));
    const missing = ids.filter((id) => {
      const game = stored.get(id);
      return !game || Date.parse(game.fetchedAt) <= threshold;
    });
    if (missing.length > 0) {
      await upsertGames(this.db, await this.bgg.things(missing), this.now().toISOString());
      // All of them, because the new games can bring links to the others.
      stored = new Map((await getGames(this.db, ids)).map((g) => [g.bggId, g]));
    }
    return ids.flatMap((id) => stored.get(id) ?? []);
  }

  /** Searches BGG, stores the games found, and returns them split into base games and expansions. */
  async search(query: string): Promise<SearchResult> {
    const q = query.trim().toLowerCase();
    const cacheKey = new Request(`https://cache.bg-tracker/games-search?q=${encodeURIComponent(q)}`);
    const cached = await caches.default.match(cacheKey);
    if (cached) return cached.json<SearchResult>();

    const found = await this.bgg.search(q);
    const exact = (name: string) => name.toLowerCase() === q;
    const prefix = (name: string) => !exact(name) && name.toLowerCase().startsWith(q);
    const ranked = [
      ...found.filter((i) => exact(i.name)),
      ...found.filter((i) => prefix(i.name)),
      ...found.filter((i) => !exact(i.name) && !prefix(i.name)),
    ];
    const wanted = [...new Set(ranked.map((i) => i.bggId))].slice(0, MAX_SEARCH_IDS);
    const exactIds = new Set(found.filter((i) => exact(i.name)).map((i) => i.bggId));

    const games = await this.loadGames(wanted);
    const order = (a: Game, b: Game) =>
      Number(exactIds.has(b.bggId)) - Number(exactIds.has(a.bggId)) ||
      (b.bggRatingsCount ?? -1) - (a.bggRatingsCount ?? -1);
    const result: SearchResult = {
      base: games.filter((g) => g.kind === 'base').sort(order),
      expansions: games.filter((g) => g.kind === 'expansion').sort(order),
    };
    await caches.default.put(
      cacheKey,
      Response.json(result, { headers: { 'Cache-Control': `max-age=${SEARCH_CACHE_SECONDS}` } }),
    );
    return result;
  }
}
