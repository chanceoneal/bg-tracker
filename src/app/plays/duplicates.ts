import { HistoryPlay, PlayPlayer, SharedPlay } from './play.types';
import { pairKey } from './play-marks.service';

const SAME_EVENING_MS = 6 * 60 * 60 * 1000;

/** Two copies of what looks like one play. `mine` is the user's own copy, when they logged one. */
export type Duplicate = { mine: HistoryPlay | null; theirs: SharedPlay; other: SharedPlay | null };

/** Whose account a player has: the user's, a friend's, or their guest's link. Null for a plain guest. */
export function accountOf(player: PlayPlayer, me: string, linked: ReadonlyMap<string, string>): string | null {
  if (player.isMe) return me;
  return player.userId ?? (player.guestId ? (linked.get(player.guestId) ?? null) : null);
}

const loggerOf = (play: HistoryPlay, me: string) => play.userId ?? me;
const time = (iso: string | null | undefined) => (iso ? Date.parse(iso) : null);

function sameEvening(a: HistoryPlay, b: HistoryPlay): boolean {
  if (a.playedOn === b.playedOn) return true;
  const [x, y] = [a, b].map(p => time(p.gameStartedAt ?? p.setupStartedAt ?? p.createdAt));
  return x !== null && y !== null && Math.abs(x - y) <= SAME_EVENING_MS;
}

/** False only when both were timed and one ended before the other began: two rounds, not one. */
function timesCanMatch(a: HistoryPlay, b: HistoryPlay): boolean {
  const [aStart, aEnd, bStart, bEnd] = [a.gameStartedAt, a.endedAt, b.gameStartedAt, b.endedAt].map(time);
  if (aStart === null || aEnd === null || bStart === null || bEnd === null) return true;
  return aStart <= bEnd && bStart <= aEnd;
}

/** Whether both can be the same people: an account in one is in the other, or could be one of its guests. */
function samePeople(a: HistoryPlay, b: HistoryPlay, me: string, linked: ReadonlyMap<string, string>): boolean {
  if (a.players.length !== b.players.length) return false;
  const [x, y] = [a, b].map(play => {
    const accounts = play.players.map(p => accountOf(p, me, linked));
    return { known: new Set(accounts.filter(id => id !== null)), guests: accounts.filter(id => id === null).length };
  });
  const missing = (from: typeof x, to: typeof x) => [...from.known].filter(id => !to.known.has(id)).length;
  return missing(x, y) <= y.guests && missing(y, x) <= x.guests;
}

export function looksSame(a: HistoryPlay, b: HistoryPlay, me: string, linked: ReadonlyMap<string, string>): boolean {
  return (
    loggerOf(a, me) !== loggerOf(b, me) &&
    a.bggId !== null &&
    a.bggId === b.bggId &&
    sameEvening(a, b) &&
    timesCanMatch(a, b) &&
    samePeople(a, b, me, linked)
  );
}

/** Pairs to ask about, the user's own copies first. `shared` leaves out plays the user has hidden. */
export function findDuplicates(
  own: HistoryPlay[],
  shared: SharedPlay[],
  notDuplicates: ReadonlySet<string>,
  me: string,
  linked: ReadonlyMap<string, string>,
): Duplicate[] {
  const found: Duplicate[] = [];
  const ask = (a: HistoryPlay, b: SharedPlay) => !notDuplicates.has(pairKey(a.id, b.id)) && looksSame(a, b, me, linked);
  for (const theirs of shared) {
    for (const mine of own) if (ask(mine, theirs)) found.push({ mine, theirs, other: null });
  }
  shared.forEach((theirs, i) => {
    for (const other of shared.slice(i + 1)) if (ask(theirs, other)) found.push({ mine: null, theirs, other });
  });
  return found.sort((a, b) => Number(a.mine === null) - Number(b.mine === null));
}

/** What would be lost by keeping only `other`: scores, scoresheet, times, notes and photos it doesn't have. */
export function onlyIn(play: HistoryPlay, photos: number, other: HistoryPlay): string[] {
  const scored = (p: HistoryPlay) => p.players.some(player => player.score !== null);
  const lost: string[] = [];
  if (scored(play) && !scored(other)) lost.push('scores');
  if (play.sheet && !other.sheet) lost.push('scoresheet');
  if (play.gameStartedAt && play.endedAt && !(other.gameStartedAt && other.endedAt)) lost.push('times');
  if (play.notes) lost.push('notes');
  if (photos > 0) lost.push(photos === 1 ? '1 photo' : `${photos} photos`);
  return lost;
}
