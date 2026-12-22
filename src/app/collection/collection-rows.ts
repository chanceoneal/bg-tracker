import { CachedGame } from '../sync/app-db';
import { formatPlayers, formatTime } from '../games/game-page/game-format';
import { CollectionEntry, GameIdentity, ListName } from './collection.types';

export type View = 'all' | ListName;
export type SortKey = 'name' | 'players' | 'minutes' | 'weight';
type Games = ReadonlyMap<number, CachedGame>;

export type CollectionRow = GameIdentity & {
  thumbnailUrl: string | null;
  /** Including the owned expansions. */
  minPlayers: number | null;
  maxPlayers: number | null;
  minTime: number | null;
  maxTime: number | null;
  playingTime: number | null;
  weight: number | null;
  expansionCount: number;
  lists: ReadonlySet<ListName>;
};

/**
 * The rows of a list. An owned expansion is counted under its owned base game instead of having a row.
 * A base game that isn't owned counts none: its owned expansions have rows of their own.
 */
export function buildRows(entries: CollectionEntry[], games: Games, view: View): CollectionRow[] {
  const lists = new Map<number, Set<ListName>>();
  const owned = new Map<number, GameIdentity['kind']>();
  const shown = new Map<number, CollectionEntry>();
  for (const entry of entries) {
    if (!lists.has(entry.bggId)) lists.set(entry.bggId, new Set());
    lists.get(entry.bggId)!.add(entry.list);
    if (entry.list === 'owned') owned.set(entry.bggId, games.get(entry.bggId)?.kind ?? entry.kind);
    if (view === 'all' || entry.list === view) shown.set(entry.bggId, entry);
  }

  const expansions = ownedExpansions(owned, games);
  const nested = new Set([...expansions].flatMap(([base, ids]) => (owned.has(base) ? ids : [])));
  const hidden = (bggId: number) =>
    nested.has(bggId) && (view === 'owned' || (view === 'all' && lists.get(bggId)!.size === 1));

  return [...shown.values()]
    .filter(entry => !hidden(entry.bggId))
    .map(entry => {
      const game = games.get(entry.bggId);
      const mine = owned.has(entry.bggId) ? (expansions.get(entry.bggId) ?? []) : [];
      const players = playersWithExpansions(game, mine.map(id => games.get(id)));
      return {
        bggId: entry.bggId,
        name: game?.name ?? entry.name,
        kind: game?.kind ?? entry.kind,
        thumbnailUrl: game?.thumbnailUrl ?? null,
        minPlayers: players.min,
        maxPlayers: players.max,
        minTime: game?.minTime ?? null,
        maxTime: game?.maxTime ?? null,
        playingTime: game?.playingTime ?? null,
        weight: game?.weight ?? null,
        expansionCount: mine.length,
        lists: lists.get(entry.bggId)!,
      };
    });
}

/** The owned expansions of each base game, owned or not. Either game's stored copy can have the link. */
export function ownedExpansions(owned: ReadonlyMap<number, GameIdentity['kind']>, games: Games): Map<number, number[]> {
  const byBase = new Map<number, Set<number>>();
  const link = (base: number, expansion: number) => {
    if (owned.get(expansion) !== 'expansion') return;
    // BoardGameGeek also links expansions to expansions; those aren't base games.
    if ((games.get(base)?.kind ?? owned.get(base)) === 'expansion') return;
    if (!byBase.has(base)) byBase.set(base, new Set());
    byBase.get(base)!.add(expansion);
  };
  for (const game of games.values()) {
    for (const expansion of game.expansions) link(game.bggId, expansion.bggId);
    for (const base of game.baseGames) link(base.bggId, game.bggId);
  }
  return new Map([...byBase].map(([base, ids]) => [base, [...ids]]));
}

type Players = { min: number | null; max: number | null };

/** The lowest minimum and highest maximum of a base game and its expansions, ignoring what isn't known. */
export function playersWithExpansions(base: CachedGame | undefined, expansions: (CachedGame | undefined)[]): Players {
  const known = (values: (number | null | undefined)[]) => values.filter(value => value != null);
  const all = [base, ...expansions];
  const mins = known(all.map(game => game?.minPlayers));
  const maxes = known(all.map(game => game?.maxPlayers));
  return { min: mins.length ? Math.min(...mins) : null, max: maxes.length ? Math.max(...maxes) : null };
}

/** "+2 expansions", or nothing. */
export function expansionsText(row: CollectionRow): string {
  return row.expansionCount === 0 ? '' : `+${row.expansionCount} ${row.expansionCount === 1 ? 'expansion' : 'expansions'}`;
}

/** "2–4 players · 30–45 min · +1 expansion", with what is known. */
export function rowDetails(row: CollectionRow): string {
  const players = formatPlayers(row.minPlayers, row.maxPlayers, []);
  return [
    players && `${players} ${players === '1' ? 'player' : 'players'}`,
    formatTime(row.minTime, row.maxTime, row.playingTime),
    expansionsText(row),
  ]
    .filter(part => part)
    .join(' · ');
}

const VALUES: Record<Exclude<SortKey, 'name'>, (row: CollectionRow) => (number | null)[]> = {
  players: row => [row.minPlayers, row.maxPlayers],
  minutes: row => [row.playingTime ?? row.maxTime ?? row.minTime],
  weight: row => [row.weight],
};

/** Rows without a value come last in both directions, and ties go by name. */
export function sortRows(rows: CollectionRow[], key: SortKey, descending: boolean): CollectionRow[] {
  const direction = descending ? -1 : 1;
  const byName = (a: CollectionRow, b: CollectionRow) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  if (key === 'name') return [...rows].sort((a, b) => direction * byName(a, b));
  return [...rows].sort((a, b) => {
    const [left, right] = [VALUES[key](a), VALUES[key](b)];
    for (let i = 0; i < left.length; i++) {
      const [x, y] = [left[i], right[i]];
      if (x === y) continue;
      if (x === null) return 1;
      if (y === null) return -1;
      return direction * (x - y);
    }
    return byName(a, b);
  });
}
