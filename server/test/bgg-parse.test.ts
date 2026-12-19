import { describe, expect, it } from 'vitest';
import { parseSearch, parseThings } from '../src/bgg/parse.js';
import { CASCADIA_THING, EMPTY_ITEMS, LANDMARKS_THING, SEARCH, SPARSE_THING } from './fixtures/bgg.js';

describe('BGG XML parsing', () => {
  it('parses a base game with stats, best counts, links and decoded text', () => {
    const [g] = parseThings(CASCADIA_THING);
    expect(g).toMatchObject({
      bggId: 295947, kind: 'base', name: 'Cascadia', year: 2021, minPlayers: 1, maxPlayers: 4,
      bestPlayers: [2, 3], minTime: 30, maxTime: 45, playingTime: 45, weight: 1.85, bggRating: 7.9, bggRatingsCount: 60000,
    });
    expect(g.description).toContain('&');
    expect(g.description).not.toContain('&amp;');
    expect(g.description).toContain('\n');
    expect(g.imageUrl).toContain('cf.geekdo-images.com');
    expect(g.thumbnailUrl).toContain('cf.geekdo-images.com');
    expect(g.expansions).toContainEqual({ bggId: 314343, name: 'Cascadia: Landmarks' });
    expect(g.expansions).toHaveLength(2);
    expect(g.baseGames).toEqual([]);
  });

  it('decodes a description that BGG encoded twice', () => {
    const xml = (text: string) =>
      `<items><item type="boardgame" id="1"><name type="primary" value="X" /><description>${text}</description></item></items>`;
    const description = (text: string) => parseThings(xml(text))[0].description;
    expect(description('A &amp;amp; B&amp;#10;C')).toBe('A & B\nC');
    expect(description('&amp;quot;K&amp;uuml;nstler&amp;quot; &amp;mdash; caf&amp;eacute;&amp;#039;s')).toBe('"K\u00fcnstler" \u2014 caf\u00e9\'s');
    expect(description('Rock &amp; roll &amp;unknown; 5 &amp;lt; 6')).toBe('Rock & roll &unknown; 5 < 6');
  });

  it('parses an expansion with two base games', () => {
    const [g] = parseThings(LANDMARKS_THING);
    expect(g.kind).toBe('expansion');
    expect(g.baseGames).toEqual([{ bggId: 295947, name: 'Cascadia' }, { bggId: 999001, name: 'Cascadia Junior' }]);
    expect(g.expansions).toEqual([]);
  });

  it('turns missing fields into null or empty', () => {
    const [g] = parseThings(SPARSE_THING);
    expect(g).toMatchObject({
      year: null, bestPlayers: [], imageUrl: null, thumbnailUrl: null, weight: null,
      bggRating: null, minPlayers: null, playingTime: null, description: '',
    });
  });

  it('dedupes search items and keeps BGG order', () => {
    const items = parseSearch(SEARCH);
    expect(items.map((i) => i.bggId)).toEqual([295947, 314343, 400001]);
    expect(items.find((i) => i.year === null)).toBeDefined();
  });

  it('returns [] for empty results', () => {
    expect(parseSearch(EMPTY_ITEMS)).toEqual([]);
    expect(parseThings(EMPTY_ITEMS)).toEqual([]);
  });
});
