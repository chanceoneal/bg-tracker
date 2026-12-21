import { describe, expect, it } from 'vitest';
import { parseCollection } from '../src/bgg/parse.js';
import { toPreviewGames } from '../src/collection/service.js';
import {
  COLLECTION_BASE,
  COLLECTION_EMPTY,
  COLLECTION_EXPANSIONS,
  collectionItem,
  collectionXml,
} from './fixtures/bgg-collection.js';

const base = parseCollection(COLLECTION_BASE);
const expansions = parseCollection(COLLECTION_EXPANSIONS);
const preview = toPreviewGames(base, expansions);
const listsOf = (bggId: number) => preview.find((g) => g.bggId === bggId)?.lists;

describe('parseCollection', () => {
  it('reads one item per copy with its statuses', () => {
    expect(base).toHaveLength(10);
    expect(base[0]).toEqual({
      bggId: 295947, name: 'Cascadia',
      own: true, wishlist: false, wishlistPriority: null, wantToBuy: false, wantToPlay: true,
    });
    expect(base.find((i) => i.bggId === 900003)).toMatchObject({ wishlist: true, wishlistPriority: 3 });
  });

  it('keeps names as text', () => {
    expect(base.find((i) => i.bggId === 421)?.name).toBe('1830');
    expect(base.find((i) => i.bggId === 900007)?.name).toBe('007');
  });

  it('decodes entities in names once', () => {
    const [item] = parseCollection(collectionXml(collectionItem(1, 'boardgame', 'Tea &amp; Biscuits &amp;amp; More', { own: true })));
    expect(item?.name).toBe('Tea & Biscuits &amp; More');
  });

  it('names an item without a name by its ID, since a record needs a name', () => {
    const xml = collectionXml(collectionItem(9, 'boardgame', 'x', { own: true }).replace('<name sortindex="1">x</name>', ''));
    expect(parseCollection(xml)[0]?.name).toBe('#9');
  });

  it('reads an empty collection', () => {
    expect(parseCollection(COLLECTION_EMPTY)).toEqual([]);
  });
});

describe('toPreviewGames', () => {
  it('maps statuses to lists', () => {
    expect(listsOf(295947)).toEqual(['owned', 'want_to_play']);
    expect(listsOf(237182)).toEqual(['wishlist']);
    expect(listsOf(900003)).toEqual(['wishlist']);
    expect(listsOf(900005)).toBeUndefined();
    expect(listsOf(900010)).toBeUndefined();
    expect(listsOf(900011)).toEqual(['owned']);
  });

  it('keeps names and kinds', () => {
    expect(preview.find((g) => g.bggId === 421)).toEqual({ bggId: 421, name: '1830', kind: 'base', lists: ['owned'] });
    expect(preview.find((g) => g.bggId === 314343)).toEqual({
      bggId: 314343, name: 'Cascadia: Landmarks', kind: 'expansion', lists: ['owned'],
    });
  });

  it('combines several copies', () => {
    expect(preview.filter((g) => g.bggId === 230802)).toEqual([
      { bggId: 230802, name: 'Azul', kind: 'base', lists: ['owned', 'want_to_play'] },
    ]);
  });

  it('treats a game in both responses as one expansion', () => {
    const both = (status: Parameters<typeof collectionItem>[3]) =>
      parseCollection(collectionXml(collectionItem(7, 'boardgame', 'Mislabelled', status)));
    const games = toPreviewGames(both({ own: true }), both({ wanttoplay: true }));
    expect(games).toEqual([{ bggId: 7, name: 'Mislabelled', kind: 'expansion', lists: ['owned', 'want_to_play'] }]);
  });

  it('wants to buy even when the wishlist says not to', () => {
    const items = parseCollection(
      collectionXml(collectionItem(8, 'boardgame', 'Both', { wanttobuy: true, wishlist: true, wishlistpriority: 5 })),
    );
    expect(toPreviewGames(items, [])).toEqual([{ bggId: 8, name: 'Both', kind: 'base', lists: ['wishlist'] }]);
  });

  it('returns nothing for an empty collection', () => {
    expect(toPreviewGames([], [])).toEqual([]);
  });
});
