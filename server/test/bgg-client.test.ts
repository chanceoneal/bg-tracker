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

  const BUSY = { status: 503, message: 'BoardGameGeek is busy, try again shortly' };
  const NOT_RESULTS: [string, () => Response][] = [
    ['a 202', () => new Response(EMPTY_ITEMS, { status: 202 })],
    ['an HTML page', () => new Response('<!DOCTYPE html><html><body>Down for <items>maintenance</items></body></html>')],
    ['a message', () => new Response('<?xml version="1.0"?><message>Your request has been accepted</message>')],
    ['an empty body', () => new Response('')],
  ];

  it.each(NOT_RESULTS)('is busy when %s comes back twice', async (_name, response) => {
    const spy = mockBgg({ search: response, thing: response });
    await expect(new BggClient('tok', 0).search('x')).rejects.toMatchObject(BUSY);
    expect(spy).toHaveBeenCalledTimes(2);
    await expect(new BggClient('tok', 0).things([1])).rejects.toMatchObject(BUSY);
  });

  it.each(NOT_RESULTS)('uses the retry after %s', async (_name, response) => {
    let calls = 0;
    mockBgg({ search: () => (++calls === 1 ? response() : new Response(SEARCH)) });
    expect((await new BggClient('tok', 0).search('cascadia')).length).toBeGreaterThan(0);
  });

  it.each(['<items total="0"/>', '<items></items>', '\uFEFF<?xml version="1.0"?>\n<!-- hi -->\n<items total="0"></items>'])(
    'accepts an empty result (%s)',
    async (xml) => {
      const spy = mockBgg({ search: xml });
      expect(await new BggClient('tok', 0).search('x')).toEqual([]);
      expect(spy).toHaveBeenCalledTimes(1);
    },
  );
});
