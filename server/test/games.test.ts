import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BggClient } from '../src/bgg/client.js';
import { parseThings } from '../src/bgg/parse.js';
import { GamesService } from '../src/games/service.js';
import { getGames, upsertGames } from '../src/games/store.js';
import type { Game } from '../src/games/types.js';
import { mockBgg } from './bgg-mock.js';
import { CASCADIA_THING, EMPTY_ITEMS, LANDMARKS_THING } from './fixtures/bgg.js';
import { api, auth, registerUser } from './helpers.js';

const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY).toISOString();

afterEach(async () => {
  vi.restoreAllMocks();
  await env.DB.batch([env.DB.prepare('DELETE FROM games'), env.DB.prepare('DELETE FROM game_links')]);
});

describe('GET /api/games/:bggId', () => {
  it('fetches a game from BGG on first view and stores it', async () => {
    const { token } = await registerUser();
    const spy = mockBgg({ thing: () => CASCADIA_THING });
    const res = await api('/api/games/295947', auth(token));
    expect(res.status).toBe(200);
    const { game } = await res.json<{ game: Game }>();
    expect(game).toMatchObject({ bggId: 295947, name: 'Cascadia', bestPlayers: [2, 3] });
    expect(game.imageUrl).toMatch(/^\/img\/bgg\//);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('serves from D1 within 30 days without calling BGG', async () => {
    const { token } = await registerUser();
    await upsertGames(env.DB, parseThings(CASCADIA_THING), daysAgo(29));
    const spy = mockBgg({ thing: () => CASCADIA_THING });
    const res = await api('/api/games/295947', auth(token));
    expect(res.status).toBe(200);
    expect(spy).not.toHaveBeenCalled();
  });

  it('refetches after 30 days', async () => {
    const { token } = await registerUser();
    const old = daysAgo(31);
    await upsertGames(env.DB, parseThings(CASCADIA_THING), old);
    const spy = mockBgg({ thing: () => CASCADIA_THING });
    const res = await api('/api/games/295947', auth(token));
    const { game } = await res.json<{ game: Game }>();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(game.fetchedAt > old).toBe(true);
  });

  it('measures age from the service clock', async () => {
    await upsertGames(env.DB, parseThings(CASCADIA_THING), '2026-01-01T00:00:00.000Z');
    const spy = mockBgg({ thing: () => CASCADIA_THING });
    const service = (now: string) => new GamesService(env.DB, new BggClient('t', 0), () => new Date(now));
    await service('2026-01-30T00:00:00.000Z').getGame(295947);
    expect(spy).not.toHaveBeenCalled();
    await service('2026-02-01T00:00:00.000Z').getGame(295947);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('reads links from either side', async () => {
    await upsertGames(env.DB, parseThings(LANDMARKS_THING), daysAgo(0));
    const [landmarks] = await getGames(env.DB, [314343]);
    expect(landmarks!.baseGames.map((b) => b.bggId).sort()).toEqual([295947, 999001]);
    await upsertGames(env.DB, parseThings(CASCADIA_THING), daysAgo(0));
    const [cascadia] = await getGames(env.DB, [295947]);
    expect(cascadia!.expansions.map((e) => e.bggId)).toContain(314343);
  });

  it('replaces a base game\'s links when it is stored again', async () => {
    await upsertGames(env.DB, parseThings(CASCADIA_THING), daysAgo(0));
    await upsertGames(env.DB, parseThings(CASCADIA_THING.replace(/<link type="boardgameexpansion" id="372582"[^>]*>/, '')), daysAgo(0));
    const [cascadia] = await getGames(env.DB, [295947]);
    expect(cascadia!.expansions.map((e) => e.bggId)).toEqual([314343]);
  });

  it('returns 404 when BGG has no such game', async () => {
    const { token } = await registerUser();
    mockBgg({ thing: () => EMPTY_ITEMS });
    const res = await api('/api/games/5', auth(token));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Game not found' });
  });

  it('returns 400 for a non-numeric id', async () => {
    const { token } = await registerUser();
    const res = await api('/api/games/abc', auth(token));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'Invalid game id' });
  });

  it('requires login', async () => {
    expect((await api('/api/games/295947')).status).toBe(401);
  });
});

describe('GET /api/games?ids=', () => {
  it('returns cached games from D1 only', async () => {
    const { token } = await registerUser();
    await upsertGames(env.DB, parseThings(CASCADIA_THING), daysAgo(0));
    const spy = mockBgg({ thing: () => CASCADIA_THING });
    const res = await api('/api/games?ids=295947,1', auth(token));
    const { games } = await res.json<{ games: Game[] }>();
    expect(games.map((g) => g.bggId)).toEqual([295947]);
    expect(spy).not.toHaveBeenCalled();
  });

  it('rejects 51 ids, zero ids and junk', async () => {
    const { token } = await registerUser();
    const ids = Array.from({ length: 51 }, (_, i) => i + 1).join(',');
    expect((await api(`/api/games?ids=${ids}`, auth(token))).status).toBe(400);
    expect((await api('/api/games', auth(token))).status).toBe(400);
    expect((await api('/api/games?ids=1,x', auth(token))).status).toBe(400);
  });

  it('accepts 50 ids', async () => {
    const { token } = await registerUser();
    const ids = Array.from({ length: 50 }, (_, i) => i + 1).join(',');
    expect((await api(`/api/games?ids=${ids}`, auth(token))).status).toBe(200);
  });
});
