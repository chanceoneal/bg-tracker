import { ownedExpansions } from '../collection/collection-rows';
import { CollectionEntry, GameIdentity } from '../collection/collection.types';
import { FriendEntry, FriendRating } from '../friends/friends.types';
import { gameSeconds } from '../plays/play-times';
import { HistoryPlay, Rating } from '../plays/play.types';
import { CachedGame } from '../sync/app-db';
import { Night } from './night.types';

export type Weight = 'light' | 'medium' | 'heavy';
export type RatingFilter = 'any' | 'good' | 'new';
export type Filters = {
  /** `auto` follows the number of people there; null is any number. */
  players: number | 'auto' | null;
  /** The most minutes a game may take. */
  minutes: number | null;
  /** None chosen is any weight. */
  weights: Weight[];
  rating: RatingFilter;
  wanted: boolean;
};
export const NO_FILTERS: Filters = { players: 'auto', minutes: null, weights: [], rating: 'any', wanted: false };
const GOOD = 7;

/** What the picker works from. `shown` are the accounts whose lists and ratings this phone may see. */
export type Table = {
  night: Night;
  me: string;
  shown: ReadonlySet<string>;
  mine: CollectionEntry[];
  theirs: FriendEntry[];
  games: ReadonlyMap<number, CachedGame>;
  myRatings: Rating[];
  theirRatings: FriendRating[];
  history: HistoryPlay[];
};

type Range = { name: string; min: number | null; max: number | null };

export type Candidate = {
  bggId: number;
  name: string;
  base: Range;
  /** The expansions there tonight, whoever brought them. */
  expansions: Range[];
  best: number[];
  /** `ours` when it is the average of timed plays on this phone. */
  time: { minutes: number; ours: boolean } | null;
  weight: number | null;
  rating: { average: number; count: number } | null;
  /** How many people there have it on Want to Play. */
  wantedBy: number;
  playedBefore: boolean;
  playedTonight: boolean;
};

/** Someone's Owned list, as far as this phone may see it. */
export function shelf(table: Pick<Table, 'me' | 'shown' | 'mine' | 'theirs'>, ownerId: string): CollectionEntry[] {
  const entries = ownerId === table.me ? table.mine : table.shown.has(ownerId) ? table.theirs.filter(e => e.friendId === ownerId) : [];
  return entries.filter(entry => entry.list === 'owned');
}

/** Whose shelf the night plays from: the host's, or the starter's when the host has no account. */
export const shelfOwner = (night: Night) => night.hostUserId ?? night.startedBy;

/** The base games that can be played tonight: that shelf and the games brought. */
export function tonight(table: Table): Candidate[] {
  const { night, games, history } = table;
  const pool = new Map<number, GameIdentity>();
  for (const { bggId, name, kind } of [...shelf(table, shelfOwner(night)), ...night.games]) {
    if (!pool.has(bggId)) pool.set(bggId, { bggId, name: games.get(bggId)?.name ?? name, kind: games.get(bggId)?.kind ?? kind });
  }
  const expansions = ownedExpansions(new Map([...pool].map(([id, game]) => [id, game.kind])), games);

  const there = new Set(night.people.flatMap(p => (p.userId && (p.userId === table.me || table.shown.has(p.userId)) ? [p.userId] : [])));
  const wants = [
    ...table.mine.map(e => ({ ...e, person: table.me })),
    ...table.theirs.map(e => ({ ...e, person: e.friendId })),
  ].filter(e => e.list === 'want_to_play' && there.has(e.person));
  const ratings = [
    ...table.myRatings.map(r => ({ ...r, person: table.me })),
    ...table.theirRatings.map(r => ({ ...r, person: r.friendId })),
  ].filter(r => there.has(r.person));
  const wantedBy = countBy(wants.map(w => w.bggId));
  const rated = groupBy(ratings, r => r.bggId, r => r.rating);
  const played = new Set(history.map(p => p.bggId));
  const times = groupBy(history, p => p.bggId, p => (p.endedAt ? gameSeconds(p, new Date(p.endedAt)) : null));
  const done = new Set(night.plays.filter(p => p.status === 'finished').map(p => p.bggId));

  const range = (bggId: number): Range => {
    const game = games.get(bggId);
    return { name: pool.get(bggId)!.name, min: game?.minPlayers ?? null, max: game?.maxPlayers ?? null };
  };
  return [...pool.values()]
    .filter(game => game.kind === 'base')
    .map(({ bggId, name }) => {
      const game = games.get(bggId);
      const ours = average((times.get(bggId) ?? []).filter(s => s !== null && s > 0) as number[]);
      const bgg = game?.playingTime ?? game?.maxTime ?? game?.minTime ?? null;
      const ofGame = rated.get(bggId) ?? [];
      return {
        bggId,
        name,
        base: range(bggId),
        expansions: (expansions.get(bggId) ?? []).map(range),
        best: game?.bestPlayers ?? [],
        time: ours !== null ? { minutes: Math.max(1, Math.round(ours / 60)), ours: true } : bgg !== null ? { minutes: bgg, ours: false } : null,
        weight: game?.weight ?? null,
        rating: ofGame.length ? { average: average(ofGame)!, count: ofGame.length } : null,
        wantedBy: wantedBy.get(bggId) ?? 0,
        playedBefore: played.has(bggId),
        playedTonight: done.has(bggId),
      };
    })
    .sort((a, b) => b.wantedBy - a.wantedBy || (b.rating?.average ?? 0) - (a.rating?.average ?? 0) || a.name.localeCompare(b.name));
}

const allows = ({ min, max }: Range, count: number) => (min !== null || max !== null) && (min ?? 1) <= count && count <= (max ?? Infinity);

/** How a game takes this many people: by itself (`''`), with the named expansion, not at all (null), or unknown. */
export function fitsWith(game: Candidate, count: number): string | null | undefined {
  if (allows(game.base, count)) return '';
  const expansion = game.expansions.find(e => allows(e, count));
  if (expansion) return expansion.name;
  return game.base.min === null && game.base.max === null ? undefined : null;
}

export function weightOf(weight: number): Weight {
  return weight < 2 ? 'light' : weight <= 3 ? 'medium' : 'heavy';
}

export type Missing = 'players' | 'time' | 'weight';
export type Picked = { matches: Candidate[]; unsure: { game: Candidate; missing: Missing[] }[] };

/** The games that match, in order, and those that might but lack a detail a filter needs. `count` is the number of people, null for any. */
export function applyFilters(games: Candidate[], filters: Filters, count: number | null): Picked {
  const matches: Candidate[] = [];
  const unsure: Picked['unsure'] = [];
  for (const game of games) {
    const missing: Missing[] = [];
    if (count !== null) {
      const fits = fitsWith(game, count);
      if (fits === null) continue;
      if (fits === undefined) missing.push('players');
    }
    if (filters.minutes !== null) {
      if (game.time === null) missing.push('time');
      else if (game.time.minutes > filters.minutes) continue;
    }
    if (filters.weights.length > 0) {
      if (game.weight === null) missing.push('weight');
      else if (!filters.weights.includes(weightOf(game.weight))) continue;
    }
    if (filters.rating === 'good' && (game.rating?.average ?? 0) < GOOD) continue;
    if (filters.rating === 'new' && game.playedBefore) continue;
    if (filters.wanted && game.wantedBy === 0) continue;
    if (missing.length > 0) unsure.push({ game, missing });
    else matches.push(game);
  }
  return { matches, unsure };
}

export const playerCount = (filters: Filters, people: number) => (filters.players === 'auto' ? people : filters.players);

export type FilterName = 'players' | 'minutes' | 'weights' | 'rating' | 'wanted';
export const cleared = (filters: Filters, name: FilterName): Filters => ({ ...filters, [name]: name === 'players' ? null : NO_FILTERS[name] });

/** The one filter that, once cleared, brings back the most games; null when none does alone. */
export function blocking(games: Candidate[], filters: Filters, people: number): { filter: FilterName; games: number } | null {
  const names: FilterName[] = ['players', 'minutes', 'weights', 'rating', 'wanted'];
  const options = names.map(filter => {
    const without = cleared(filters, filter);
    return { filter, games: applyFilters(games, without, playerCount(without, people)).matches.length };
  });
  const best = options.reduce((a, b) => (b.games > a.games ? b : a));
  return best.games > 0 ? best : null;
}

/** A game at random, each as likely, but not the one just shown unless it is the only one. */
export function pickRandom(games: Candidate[], previous: number | null, random: () => number = Math.random): Candidate | null {
  const others = games.filter(game => game.bggId !== previous);
  const from = others.length > 0 ? others : games;
  return from[Math.floor(random() * from.length)] ?? null;
}

function average(values: number[]): number | null {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
}

function countBy(ids: number[]): Map<number, number> {
  const counts = new Map<number, number>();
  for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1);
  return counts;
}

function groupBy<T, V>(items: T[], key: (item: T) => number | null, value: (item: T) => V): Map<number, V[]> {
  const groups = new Map<number, V[]>();
  for (const item of items) {
    const id = key(item);
    if (id === null) continue;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id)!.push(value(item));
  }
  return groups;
}
