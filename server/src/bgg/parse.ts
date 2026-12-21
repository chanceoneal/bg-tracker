import { XMLParser } from 'fast-xml-parser';
import { htmlDecoder } from './entities.js';

export type ParsedSearchItem = { bggId: number; name: string; year: number | null };

export type ParsedGame = {
  bggId: number;
  kind: 'base' | 'expansion';
  name: string;
  year: number | null;
  minPlayers: number | null;
  maxPlayers: number | null;
  bestPlayers: number[];
  minTime: number | null;
  maxTime: number | null;
  playingTime: number | null;
  weight: number | null;
  bggRating: number | null;
  bggRatingsCount: number | null;
  description: string;
  imageUrl: string | null;
  thumbnailUrl: string | null;
  expansions: { bggId: number; name: string }[];
  baseGames: { bggId: number; name: string }[];
};

/** One `<item>` of a collection answer. BGG sends one per copy, so a game can appear more than once. */
export type ParsedCollectionItem = {
  bggId: number;
  name: string;
  own: boolean;
  wishlist: boolean;
  wishlistPriority: number | null;
  wantToBuy: boolean;
  wantToPlay: boolean;
};

type Node = Record<string, any>;

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '',
  entityDecoder: htmlDecoder(),
  isArray: (tag, _path, _leaf, isAttribute) => !isAttribute && ['item', 'name', 'link', 'results', 'result', 'poll'].includes(tag),
});

// Collection names are element text, not attributes; leave them as text so "1830" and "007" stay as written.
const collectionParser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '',
  parseTagValue: false,
  entityDecoder: htmlDecoder(),
  isArray: (tag, _path, _leaf, isAttribute) => !isAttribute && tag === 'item',
});

const entities = htmlDecoder();

/** Whether the body is a BGG result, which may be empty, rather than an error page or a message. */
export function isResult(xml: string): boolean {
  return /^\s*(?:<[?!][^>]*>\s*)*<items[\s/>]/.test(xml);
}

function items(xml: string): Node[] {
  return parser.parse(xml).items?.item ?? [];
}

// BGG uses 0 (or a missing value) for "no data".
function num(value: unknown): number | null {
  const n = Number(value);
  return value === undefined || value === '' || !Number.isFinite(n) || n === 0 ? null : n;
}

function primaryName(item: Node): string {
  const names: Node[] = item.name ?? [];
  return (names.find((n) => n.type === 'primary') ?? names[0])?.value ?? '';
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

// BGG encodes descriptions twice (`&amp;#10;`). The parser undoes the first, this the second.
function description(value: unknown): string {
  return entities.decode(text(value) ?? '');
}

// A count is "best" when its Best votes beat both Recommended and Not Recommended.
// Counts like "4+" are ignored.
function bestPlayers(item: Node): number[] {
  const poll: Node | undefined = (item.poll ?? []).find((p: Node) => p.name === 'suggested_numplayers');
  const best: number[] = [];
  for (const results of poll?.results ?? []) {
    if (!/^\d+$/.test(String(results.numplayers))) continue;
    const votes = (label: string) =>
      Number((results.result ?? []).find((r: Node) => r.value === label)?.numvotes ?? 0);
    if (votes('Best') > votes('Recommended') && votes('Best') > votes('Not Recommended')) {
      best.push(Number(results.numplayers));
    }
  }
  return best.sort((a, b) => a - b);
}

function links(item: Node, inbound: boolean) {
  return (item.link ?? [])
    .filter((l: Node) => l.type === 'boardgameexpansion' && (l.inbound === 'true') === inbound)
    .map((l: Node) => ({ bggId: Number(l.id), name: String(l.value) }));
}

export function parseSearch(xml: string): ParsedSearchItem[] {
  const seen = new Set<number>();
  const result: ParsedSearchItem[] = [];
  for (const item of items(xml)) {
    const bggId = Number(item.id);
    if (seen.has(bggId)) continue;
    seen.add(bggId);
    result.push({ bggId, name: primaryName(item), year: num(item.yearpublished?.value) });
  }
  return result;
}

export function parseThings(xml: string): ParsedGame[] {
  return items(xml).map((item) => {
    const ratings = item.statistics?.ratings;
    return {
      bggId: Number(item.id),
      kind: item.type === 'boardgameexpansion' ? 'expansion' : 'base',
      name: primaryName(item),
      year: num(item.yearpublished?.value),
      minPlayers: num(item.minplayers?.value),
      maxPlayers: num(item.maxplayers?.value),
      bestPlayers: bestPlayers(item),
      minTime: num(item.minplaytime?.value),
      maxTime: num(item.maxplaytime?.value),
      playingTime: num(item.playingtime?.value),
      weight: num(ratings?.averageweight?.value),
      bggRating: num(ratings?.average?.value),
      bggRatingsCount: num(ratings?.usersrated?.value),
      description: description(item.description),
      imageUrl: text(item.image),
      thumbnailUrl: text(item.thumbnail),
      expansions: links(item, false),
      baseGames: links(item, true),
    };
  });
}

export function parseCollection(xml: string): ParsedCollectionItem[] {
  const items: Node[] = collectionParser.parse(xml).items?.item ?? [];
  return items.map((item) => {
    const status: Node = item.status ?? {};
    const name = typeof item.name === 'object' ? item.name['#text'] : item.name;
    return {
      bggId: Number(item.objectid),
      // A record needs a name; the game's details replace it on screen once they load.
      name: name ? String(name) : `#${item.objectid}`,
      own: status.own === '1',
      wishlist: status.wishlist === '1',
      wishlistPriority: num(status.wishlistpriority),
      wantToBuy: status.wanttobuy === '1',
      wantToPlay: status.wanttoplay === '1',
    };
  });
}
