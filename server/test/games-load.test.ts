import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseThings } from '../src/bgg/parse.js';
import { upsertGames } from '../src/games/store.js';
import type { Game } from '../src/games/types.js';
import { mockBgg } from './bgg-mock.js';
import { api, jsonPost, registerUser } from './helpers.js';

const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (n: number) => new Date(Date.now() - n * DAY).toISOString();

const thingsXml = (ids: number[]) =>
  `<items>${ids
    .map((id) => `<item type="boardgame" id="${id}"><name type="primary" value="Game ${id}" /></item>`)
    .join('')}</items>`;

const store = (id: number, fetchedAt: string) => upsertGames(env.DB, parseThings(thingsXml([id])), fetchedAt);

function load(token: string | null, ids: unknown): Promise<Response> {
  const init = jsonPost({ ids });
  return api('/api/games/load', {
    ...init,
    headers: { ...init.headers, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
}

const loadedIds = async (res: Response) => (await res.json<{ games: Game[] }>()).games.map((g) => g.bggId);

afterEach(async () => {
  vi.restoreAllMocks();
  await env.DB.batch([env.DB.prepare('DELETE FROM games'), env.DB.prepare('DELETE FROM game_links')]);
});

describe('POST /api/games/load', () => {
  it('fetches only missing and old games, in one request', async () => {
    const { token } = await registerUser();
    await store(1, daysAgo(1));
    await store(2, daysAgo(31));
    const asked: number[][] = [];
    mockBgg({ thing: (ids) => (asked.push(ids), thingsXml(ids)) });
    const res = await load(token, [3, 1, 2]);
    expect(res.status).toBe(200);
    expect(await loadedIds(res)).toEqual([3, 1, 2]);
    expect(asked).toEqual([[3, 2]]);
  });

  it("doesn't call BGG when everything is fresh", async () => {
    const { token } = await registerUser();
    await store(1, daysAgo(29));
    const spy = mockBgg({ thing: thingsXml });
    expect(await loadedIds(await load(token, [1]))).toEqual([1]);
    expect(spy).not.toHaveBeenCalled();
  });

  it("leaves out games BGG doesn't know", async () => {
    const { token } = await registerUser();
    mockBgg({ thing: (ids) => thingsXml(ids.filter((id) => id !== 9)) });
    const res = await load(token, [8, 9]);
    expect(res.status).toBe(200);
    expect(await loadedIds(res)).toEqual([8]);
  });

  it('asks BGG once for a repeated ID', async () => {
    const { token } = await registerUser();
    const asked: number[][] = [];
    mockBgg({ thing: (ids) => (asked.push(ids), thingsXml(ids)) });
    expect(await loadedIds(await load(token, [5, 5]))).toEqual([5]);
    expect(asked).toEqual([[5]]);
  });

  it.each([
    ['no IDs', []],
    ['21 IDs', Array.from({ length: 21 }, (_, i) => i + 1)],
    ['a zero', [0]],
    ['text', ['a']],
    ['no list', 'a'],
  ])('refuses %s', async (_label, ids) => {
    const { token } = await registerUser();
    const res = await load(token, ids);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'ids needs 1 to 20 game ids' });
  });

  it('requires a login', async () => {
    expect((await load(null, [1])).status).toBe(401);
  });

  it('shares the games rate limit', async () => {
    const { token } = await registerUser();
    await store(1, daysAgo(1));
    const statuses: number[] = [];
    for (let i = 0; i < 31; i++) statuses.push((await load(token, [1])).status);
    expect(statuses.slice(0, 30)).toEqual(Array(30).fill(200));
    expect(statuses[30]).toBe(429);
  });
});
