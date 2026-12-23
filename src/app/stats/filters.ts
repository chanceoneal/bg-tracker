import { accountOf } from '../plays/duplicates';
import { HistoryPlay, PlayPlayer } from '../plays/play.types';

export type Range = 'all' | 'year' | '12m' | 'custom';

/** What Stats and History are narrowed to. `winner`, `q` and `show` are for History only. */
export type Filters = {
  range: Range;
  /** YYYY-MM-DD, for `custom`. */
  from: string | null;
  to: string | null;
  /** Person keys: every one of them was in the play. */
  people: string[];
  /** Nobody but those people and the user. */
  only: boolean;
  game: string | null;
  /** A person key, or `none` for plays with no result recorded. */
  winner: string | null;
  q: string;
  /** How many plays History has been asked to show. */
  show: number;
};

export const PAGE = 50;
export const NO_FILTERS: Filters = {
  range: 'all', from: null, to: null, people: [], only: false, game: null, winner: null, q: '', show: PAGE,
};

/** Whose guests are whose accounts. */
export type People = { me: string; linked: ReadonlyMap<string, string> };

export const ME = 'me';

/** The same for one person across plays: the user, an account or a guest. Null for a friend's guest, who is only a name. */
export function personKey(player: PlayPlayer, { me, linked }: People): string | null {
  if (player.isMe) return ME;
  const account = accountOf(player, me, linked);
  if (account !== null) return account === me ? ME : `u${account}`;
  return player.guestId ? `g${player.guestId}` : null;
}

/** The same for every play of a game. A friend's made-up game has no ID, so it goes by its logger and name. */
export function gameKey(play: HistoryPlay): string {
  if (play.bggId !== null) return `g${play.bggId}`;
  if (play.placeholderId !== null) return `p${play.placeholderId}`;
  return `n${play.userId ?? ''}:${play.gameName.trim().toLowerCase()}`;
}

export const mePlaying = (play: HistoryPlay) => play.players.find(p => p.isMe);

/** Who won, going by the stored result only. */
export function winnersOf(play: HistoryPlay): PlayPlayer[] {
  if (play.scoring === 'coop') return play.coopResult === 'won' ? play.players : [];
  return play.players.filter(p => p.won);
}

/** Whether a win or loss was recorded at all. */
export const hasResult = (play: HistoryPlay) =>
  play.scoring === 'coop' ? play.coopResult !== null : play.players.some(p => p.won);

/** The first and last day a filter lets through; null for no limit. */
export function daysOf({ range, from, to }: Filters, today: string): { from: string | null; to: string | null } {
  const [year, month] = today.split('-').map(Number);
  if (range === 'year') return { from: `${year}-01-01`, to: null };
  // Twelve whole months, this one included.
  if (range === '12m') return { from: month === 12 ? `${year}-01-01` : `${year - 1}-${String(month + 1).padStart(2, '0')}-01`, to: null };
  return range === 'custom' ? { from, to } : { from: null, to: null };
}

/** Without the filters only History has, so a link from a figure opens the plays it counted. */
export const forStats = (filters: Filters): Filters => ({ ...filters, winner: null, q: '', show: PAGE });

/** The plays that match. `history` also applies the filters only History has. */
export function filterPlays<T extends HistoryPlay>(plays: T[], filters: Filters, people: People, today: string, history = false): T[] {
  const { from, to } = daysOf(filters, today);
  const words = filters.q.toLowerCase().split(/\s+/).filter(w => w);
  return plays.filter(play => {
    if ((from && play.playedOn < from) || (to && play.playedOn > to)) return false;
    if (filters.game && gameKey(play) !== filters.game) return false;
    if (filters.people.length > 0) {
      const there = play.players.map(p => personKey(p, people));
      if (!filters.people.every(key => there.includes(key))) return false;
      if (filters.only && there.some(key => key !== ME && (key === null || !filters.people.includes(key)))) return false;
    }
    if (!history) return true;
    if (filters.winner === 'none' && hasResult(play)) return false;
    if (filters.winner && filters.winner !== 'none' && !winnersOf(play).some(p => personKey(p, people) === filters.winner)) return false;
    if (words.length > 0) {
      const text = [play.gameName, ...play.players.map(p => p.name), play.notes ?? ''].join('\n').toLowerCase();
      if (!words.every(word => text.includes(word))) return false;
    }
    return true;
  });
}

/** How many filters are on; the search box shows itself, so it isn't counted. */
export function activeCount(filters: Filters, history: boolean): number {
  return [filters.range !== 'all', filters.people.length > 0, filters.game !== null, history && filters.winner !== null].filter(on => on).length;
}

const day = (text: string | null) => (text && /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null);

/** Reads filters from the page's address; anything unknown there is ignored. */
export function fromParams(get: (name: string) => string | null): Filters {
  const range = get('range');
  const show = Number(get('show'));
  const people = (get('people') ?? '').split(',').filter(key => key);
  return {
    range: range === 'year' || range === '12m' || range === 'custom' ? range : 'all',
    from: day(get('from')),
    to: day(get('to')),
    people,
    only: people.length > 0 && get('only') === '1',
    game: get('game'),
    winner: get('winner'),
    q: get('q') ?? '',
    show: Number.isSafeInteger(show) && show > PAGE ? show : PAGE,
  };
}

/** The address's part for these filters, without the ones that are off. */
export function toParams(filters: Filters): Record<string, string> {
  const custom = filters.range === 'custom';
  const all: Record<string, string | null> = {
    range: filters.range === 'all' ? null : filters.range,
    from: custom ? filters.from : null,
    to: custom ? filters.to : null,
    people: filters.people.join(','),
    only: filters.only && filters.people.length > 0 ? '1' : null,
    game: filters.game,
    winner: filters.winner,
    q: filters.q,
    show: filters.show > PAGE ? String(filters.show) : null,
  };
  return Object.fromEntries(Object.entries(all).filter((entry): entry is [string, string] => !!entry[1]));
}
