import { afterEach, describe, expect, it, vi } from 'vitest';
import { BggClient } from '../src/bgg/client.js';
import { mockBgg } from './bgg-mock.js';
import { EMPTY_ITEMS, SEARCH } from './fixtures/bgg.js';

afterEach(() => vi.restoreAllMocks());

describe('BggClient', () => {
  it('sends the token and a BgTracker User-Agent to the search URL', async () => {
    const spy = mockBgg({ search: SEARCH });
    await new BggClient('tok').search('cascadia');
    const req = new Request(spy.mock.calls[0][0] as RequestInfo, spy.mock.calls[0][1]);
    expect(req.url).toBe('https://boardgamegeek.com/xmlapi2/search?query=cascadia&type=boardgame%2Cboardgameexpansion');
    expect(req.headers.get('authorization')).toBe('Bearer tok');
    expect(req.headers.get('user-agent')).toMatch(/^BgTracker/);
  });

  it('requests things in batches of 20 with stats', async () => {
    const seen: number[][] = [];
    const spy = mockBgg({ thing: ids => { seen.push(ids); return EMPTY_ITEMS; } });
    await new BggClient('tok').things(Array.from({ length: 45 }, (_, i) => i + 1));
    expect(seen.map(b => b.length)).toEqual([20, 20, 5]);
    expect(String(spy.mock.calls[0][0])).toContain('stats=1');
  });

  it('retries a 429 once after 2 seconds', async () => {
    const sleeps: number[] = [];
    let calls = 0;
    mockBgg({ search: () => (++calls === 1 ? new Response('', { status: 429 }) : new Response(SEARCH)) });
    const items = await new BggClient('tok', 2000, async ms => { sleeps.push(ms); }).search('cascadia');
    expect(sleeps).toEqual([2000]);
    expect(items.length).toBeGreaterThan(0);
  });

  it('gives a 503 ApiError when the retry also fails', async () => {
    mockBgg({ search: () => new Response('', { status: 502 }) });
    await expect(new BggClient('tok', 0).search('x')).rejects.toMatchObject({ status: 503, message: 'BoardGameGeek is busy, try again shortly' });
  });
});
