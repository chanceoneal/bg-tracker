import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseThings } from '../src/bgg/parse.js';
import { upsertGames } from '../src/games/store.js';
import type { Game } from '../src/games/types.js';
import { mockBgg } from './bgg-mock.js';
import { AZUL_SEARCH, azulThing, EMPTY_ITEMS, thingsXml } from './fixtures/bgg.js';
import { api, auth, registerUser } from './helpers.js';

const DAY = 24 * 60 * 60 * 1000;

afterEach(async () => {
  vi.restoreAllMocks();
  await env.DB.batch([env.DB.prepare('DELETE FROM games'), env.DB.prepare('DELETE FROM game_links')]);
});

type SearchBody = { base: Game[]; expansions: Game[] };
const search = (token: string, q: string) => api(`/api/games/search?q=${encodeURIComponent(q)}`, auth(token));
const ids = (games: Game[]) => games.map((g) => g.bggId);
const thingCalls = (spy: ReturnType<typeof mockBgg>) =>
  spy.mock.calls
    .map(([input]) => new URL(new Request(input as RequestInfo).url))
    .filter((u) => u.pathname === '/xmlapi2/thing')
    .map((u) => u.searchParams.get('id')!.split(',').map(Number));

describe('GET /api/games/search', () => {
  it('splits results into base games and expansions, exact match first then by ratings count', async () => {
    const { token } = await registerUser();
    mockBgg({ search: AZUL_SEARCH, thing: azulThing });
    const res = await search(token, 'azul');
    expect(res.status).toBe(200);
    const body = await res.json<SearchBody>();
    // exact "Azul" (100 ratings) beats the popular partial match; the other base follows by ratings count
    expect(ids(body.base)).toEqual([600002, 600001, 600005]);
    expect(ids(body.expansions)).toEqual([600003, 600004]);
    expect(body.base[0]).toMatchObject({ name: 'Azul', kind: 'base' });
  });

  it('only fetches things for games that are not fresh in D1', async () => {
    const { token } = await registerUser();
    const fresh = parseThings(azulThing([600001]));
    await upsertGames(env.DB, fresh, new Date(Date.now() - DAY).toISOString());
    const old = parseThings(azulThing([600003]));
    await upsertGames(env.DB, old, new Date(Date.now() - 31 * DAY).toISOString());
    const spy = mockBgg({ search: AZUL_SEARCH, thing: azulThing });
    const res = await search(token, 'azul fresh');
    expect(res.status).toBe(200);
    const requested = thingCalls(spy).flat().sort();
    expect(requested).toEqual([600002, 600003, 600004, 600005]);
    expect(ids((await res.json<SearchBody>()).base)).toContain(600001);
  });

  it('drops ids that BGG does not return', async () => {
    const { token } = await registerUser();
    mockBgg({ search: AZUL_SEARCH, thing: (want) => azulThing(want.filter((id) => id !== 600005)) });
    const body = await (await search(token, 'azul gone')).json<SearchBody>();
    expect(ids(body.base)).toEqual([600001, 600002]);
  });

  it('returns empty lists when BGG finds nothing', async () => {
    const { token } = await registerUser();
    mockBgg({ search: EMPTY_ITEMS, thing: () => thingsXml() });
    const res = await search(token, 'zzzzqqq');
    expect(await res.json()).toEqual({ base: [], expansions: [] });
  });

  it('caches by normalized query for 24 hours', async () => {
    const { token } = await registerUser();
    const spy = mockBgg({ search: AZUL_SEARCH, thing: azulThing });
    const first = await search(token, '  Azul Cached ');
    const second = await search(token, 'azul cached');
    expect(await second.json()).toEqual(await first.json());
    const searchCalls = spy.mock.calls.filter(([i]) => new URL(new Request(i as RequestInfo).url).pathname === '/xmlapi2/search');
    expect(searchCalls).toHaveLength(1);
  });

  it('rejects a 1-character query', async () => {
    const { token } = await registerUser();
    const res = await search(token, ' a ');
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'Search needs at least 2 characters' });
  });

  it('rejects a missing query', async () => {
    const { token } = await registerUser();
    const res = await api('/api/games/search', auth(token));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'Search needs at least 2 characters' });
  });

  it('requires login', async () => {
    expect((await api('/api/games/search?q=azul')).status).toBe(401);
  });

  it('returns 503 when BGG stays busy', async () => {
    const { token } = await registerUser();
    mockBgg({ search: () => new Response('busy', { status: 429 }) });
    const res = await search(token, 'azul busy');
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'BoardGameGeek is busy, try again shortly' });
  });

  it.each([
    ['an HTML page', '<html><body>Sorry</body></html>'],
    ['a message', '<message>Please try again later</message>'],
    ['an empty body', ''],
  ])('does not cache %s as "no games": a later search asks again', async (name, body) => {
    const { token } = await registerUser();
    mockBgg({ search: body });
    const res = await search(token, `azul after ${name}`);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'BoardGameGeek is busy, try again shortly' });
    vi.restoreAllMocks();
    mockBgg({ search: AZUL_SEARCH, thing: azulThing });
    const later = await search(token, `azul after ${name}`);
    expect(later.status).toBe(200);
    expect((await later.json<SearchBody>()).base).not.toHaveLength(0);
  });

  it('limits each user to 30 searches a minute', async () => {
    const [a, b] = [await registerUser(), await registerUser()];
    mockBgg({ search: EMPTY_ITEMS, thing: () => thingsXml() });
    const statuses: number[] = [];
    for (let i = 0; i < 31; i++) statuses.push((await search(a.token, `limit query ${i}`)).status);
    expect(statuses.slice(0, 30)).toEqual(Array(30).fill(200));
    expect(statuses[30]).toBe(429);
    const limited = await search(a.token, 'limit query again');
    expect(await limited.json()).toEqual({ error: 'Too many searches, try again in a minute' });
    expect((await search(b.token, 'limit query other')).status).toBe(200);
  });
});
