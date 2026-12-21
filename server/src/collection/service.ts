import type { BggClient } from '../bgg/client.js';
import type { ParsedCollectionItem } from '../bgg/parse.js';

export type ListName = 'owned' | 'wishlist' | 'want_to_play';

const LIST_ORDER: ListName[] = ['owned', 'wishlist', 'want_to_play'];

/** BGG's wishlist priority 5 means "Don't buy this". */
const DONT_BUY = 5;

export type PreviewGame = { bggId: number; name: string; kind: 'base' | 'expansion'; lists: ListName[] };
export type Preview = { games: PreviewGame[]; removed: { bggId: number; list: ListName }[] };

function listsOf(item: ParsedCollectionItem): ListName[] {
  const lists: ListName[] = [];
  if (item.own) lists.push('owned');
  if (item.wantToBuy || (item.wishlist && item.wishlistPriority !== DONT_BUY)) lists.push('wishlist');
  if (item.wantToPlay) lists.push('want_to_play');
  return lists;
}

/**
 * Turns BGG's two collection answers into one entry per game with its lists combined.
 * A game in both answers is an expansion: the base-game answer is the one BGG mislabels.
 * An owned game isn't offered for Wishlist, and games on none of the lists are left out.
 */
export function toPreviewGames(base: ParsedCollectionItem[], expansions: ParsedCollectionItem[]): PreviewGame[] {
  const expansionIds = new Set(expansions.map((item) => item.bggId));
  const games = new Map<number, { name: string; kind: PreviewGame['kind']; lists: Set<ListName> }>();
  const add = (item: ParsedCollectionItem, kind: PreviewGame['kind']) => {
    const game = games.get(item.bggId) ?? { name: item.name, kind, lists: new Set<ListName>() };
    for (const list of listsOf(item)) game.lists.add(list);
    games.set(item.bggId, game);
  };
  for (const item of expansions) add(item, 'expansion');
  for (const item of base) add(item, expansionIds.has(item.bggId) ? 'expansion' : 'base');

  const result: PreviewGame[] = [];
  for (const [bggId, { name, kind, lists }] of games) {
    if (lists.has('owned')) lists.delete('wishlist');
    if (lists.size === 0) continue;
    result.push({ bggId, name, kind, lists: LIST_ORDER.filter((list) => lists.has(list)) });
  }
  return result;
}

export class CollectionService {
  constructor(
    private db: D1Database,
    private bgg: BggClient,
  ) {}

  /**
   * Reads a BGG user's collection and the entries this user has removed, or 'preparing' while BGG prepares either
   * half. Both requests are sent even when the first answers 202, so BGG prepares both at once.
   */
  async preview(userId: string, username: string): Promise<Preview | 'preparing'> {
    const base = await this.bgg.collection(username, 'base');
    const expansions = await this.bgg.collection(username, 'expansion');
    if (base === null || expansions === null) return 'preparing';
    const { results } = await this.db
      .prepare('SELECT bgg_id, list FROM collection_entries WHERE user_id = ? AND deleted = 1')
      .bind(userId)
      .all<{ bgg_id: number; list: ListName }>();
    return {
      games: toPreviewGames(base, expansions),
      removed: results.map((row) => ({ bggId: row.bgg_id, list: row.list })),
    };
  }
}
