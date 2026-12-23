import { Duplicate } from '../plays/duplicates';
import { HistoryPlay, Scoring } from '../plays/play.types';
import { ranks } from '../plays/play-result';
import { gameSeconds, setupSeconds } from '../plays/play-times';
import { Filters, People, daysOf, gameKey, hasResult, mePlaying, personKey, winnersOf } from './filters';

/** Games with fewer results than this are left out of the win rates by game. */
export const MIN_RESULTS = 3;
const MAX_MONTHS = 24;

/** Wins out of the plays that had a result to count. */
export type Rate = { won: number; of: number };
export const percent = ({ won, of }: Rate) => (of === 0 ? 0 : Math.round((won / of) * 100));

/**
 * Each play once: of two copies that look like one play, the user's own stays, else the first.
 * A play stands for at most one copy per logger, so two real rounds of an evening stay two.
 */
export function withoutCopies(plays: HistoryPlay[], duplicates: Duplicate[]): HistoryPlay[] {
  const dropped = new Set<string>();
  const taken = new Set<string>();
  for (const { mine, theirs, other } of duplicates) {
    const [keep, copy] = mine ? [mine, theirs] : [theirs, other!];
    const slot = `${keep.id}:${copy.userId}`;
    if (dropped.has(keep.id) || dropped.has(copy.id) || taken.has(slot)) continue;
    dropped.add(copy.id);
    taken.add(slot);
  }
  return plays.filter(p => !dropped.has(p.id));
}

/** Whether the play says who is better: against each other, with a result. */
const contested = (play: HistoryPlay) => play.scoring !== 'coop' && play.players.length > 1 && hasResult(play);
const iWon = (play: HistoryPlay) => winnersOf(play).some(p => p.isMe);
const rate = (plays: HistoryPlay[]): Rate => ({ won: plays.filter(iWon).length, of: plays.length });

const positive = (seconds: number | null) => (seconds !== null && seconds > 0 ? seconds : null);
export const playSeconds = (play: HistoryPlay) => (play.endedAt ? positive(gameSeconds(play, new Date(play.endedAt))) : null);
const preparing = (play: HistoryPlay) => (play.gameStartedAt ? positive(setupSeconds(play, new Date(play.gameStartedAt))) : null);
const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const average = (values: number[]) => (values.length > 0 ? sum(values) / values.length : null);
const known = (values: (number | null)[]) => values.filter(v => v !== null);

/** The plays the user was in: the ones stats are about. */
export const withMe = (plays: HistoryPlay[]) => plays.filter(mePlaying);

export type Summary = {
  plays: number;
  games: number;
  wins: Rate;
  coop: Rate;
  /** `timed` is how many plays the times come from. */
  time: { total: number; average: number | null; timed: number };
  setup: { average: number | null; timed: number };
};

export function summarize(all: HistoryPlay[]): Summary {
  const plays = withMe(all);
  const times = known(plays.map(playSeconds));
  const setups = known(plays.map(preparing));
  return {
    plays: plays.length,
    games: new Set(plays.map(gameKey)).size,
    wins: rate(plays.filter(contested)),
    coop: rate(plays.filter(p => p.scoring === 'coop' && hasResult(p))),
    time: { total: sum(times), average: average(times), timed: times.length },
    setup: { average: average(setups), timed: setups.length },
  };
}

export type GameStat = { key: string; name: string; bggId: number | null; placeholderId: string | null; plays: number; wins: Rate };

/** Every game, most played first. `plays` are newest first, so a game goes by its latest name. */
export function byGame(all: HistoryPlay[]): GameStat[] {
  const games = new Map<string, HistoryPlay[]>();
  for (const play of withMe(all)) {
    const key = gameKey(play);
    games.set(key, [...(games.get(key) ?? []), play]);
  }
  return [...games]
    .map(([key, plays]) => ({
      key,
      name: plays[0].gameName,
      bggId: plays[0].bggId,
      placeholderId: plays[0].placeholderId,
      plays: plays.length,
      wins: rate(plays.filter(contested)),
    }))
    .sort((a, b) => b.plays - a.plays || a.name.localeCompare(b.name));
}

/** The games with enough results to compare, best first, and how many had some but too few. */
export function winRates(games: GameStat[]): { games: GameStat[]; tooFew: number } {
  const some = games.filter(g => g.wins.of > 0);
  const enough = some.filter(g => g.wins.of >= MIN_RESULTS);
  return {
    games: enough.sort((a, b) => b.wins.won / b.wins.of - a.wins.won / a.wins.of || b.wins.of - a.wins.of || a.name.localeCompare(b.name)),
    tooFew: some.length - enough.length,
  };
}

/** A month (`2026-12`) or, over a long time, a year (`2026`). */
export type Period = { key: string; plays: number };

/**
 * Plays per month without gaps, or per year when there are more than 24 months. "This year" and
 * "Last 12 months" show every month; otherwise it starts at the first play.
 */
export function overTime(all: HistoryPlay[], filters: Filters, today: string): Period[] {
  const months = withMe(all).map(p => p.playedOn.slice(0, 7)).sort();
  if (months.length === 0) return [];
  const { from, to } = daysOf(filters, today);
  const preset = filters.range === 'year' || filters.range === '12m';
  const start = preset ? from!.slice(0, 7) : months[0];
  const latest = [to && to < today ? to : today, months.at(-1)!].map(d => d.slice(0, 7)).sort().at(-1)!;
  const counts = new Map<string, number>();
  const index = (month: string) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5)) - 1;
  const yearly = index(latest) - index(start) >= MAX_MONTHS;
  for (const month of months) {
    const key = yearly ? month.slice(0, 4) : month;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const keys: string[] = [];
  if (yearly) for (let y = Number(start.slice(0, 4)); y <= Number(latest.slice(0, 4)); y++) keys.push(String(y));
  else for (let i = index(start); i <= index(latest); i++) keys.push(`${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`);
  return keys.map(key => ({ key, plays: counts.get(key) ?? 0 }));
}

export type ScoreLine = { average: number; highest: number; lowest: number; count: number };
export type GameScores = {
  /** How the plays used were won. */
  scoring: Scoring;
  /** The user's scores, oldest first. */
  mine: { play: HistoryPlay; score: number }[];
  me: ScoreLine | null;
  everyone: ScoreLine;
  /** Plays with scores left out because the game was won another way then. */
  otherWay: number;
};

function line(scores: number[]): ScoreLine | null {
  if (scores.length === 0) return null;
  return { average: average(scores)!, highest: Math.max(...scores), lowest: Math.min(...scores), count: scores.length };
}

/** The scores of one game's plays, newest first. Null when nobody has any. */
export function scoresOf(all: HistoryPlay[]): GameScores | null {
  const scored = withMe(all).filter(p => p.scoring !== 'none' && p.players.some(one => one.score !== null));
  if (scored.length === 0) return null;
  const scoring = scored[0].scoring;
  const plays = scored.filter(p => p.scoring === scoring);
  const mine = plays.flatMap(play => {
    const score = mePlaying(play)!.score;
    return score === null ? [] : [{ play, score }];
  }).reverse();
  return {
    scoring,
    mine,
    me: line(mine.map(m => m.score)),
    everyone: line(known(plays.flatMap(p => p.players.map(one => one.score))))!,
    otherWay: scored.length - plays.length,
  };
}

/** The best score by how the game is won; null for co-op, where the result isn't the score's. */
export function best(scores: ScoreLine, scoring: Scoring): number | null {
  return scoring === 'coop' ? null : scoring === 'lowest' ? scores.lowest : scores.highest;
}

export type HeadToHead = {
  /** Plays both were in. */
  plays: number;
  /** Who won, in plays against each other. A play both won is in `me`, `them` and `both`. */
  wins: { me: number; them: number; both: number; others: number; of: number };
  higher: { me: number; them: number; level: number; of: number };
  coop: Rate;
};

export function headToHead(all: HistoryPlay[], key: string, people: People): HeadToHead {
  const result: HeadToHead = {
    plays: 0,
    wins: { me: 0, them: 0, both: 0, others: 0, of: 0 },
    higher: { me: 0, them: 0, level: 0, of: 0 },
    coop: { won: 0, of: 0 },
  };
  for (const play of all) {
    const me = mePlaying(play);
    const them = play.players.find(p => personKey(p, people) === key);
    if (!me || !them) continue;
    result.plays++;
    if (play.scoring === 'coop') {
      if (hasResult(play)) result.coop.of++;
      if (play.coopResult === 'won') result.coop.won++;
      continue;
    }
    if (play.scoring === 'teams' && me.team !== null && me.team === them.team) continue;
    if (hasResult(play)) {
      const { wins } = result;
      wins.of++;
      if (me.won) wins.me++;
      if (them.won) wins.them++;
      if (me.won && them.won) wins.both++;
      if (!me.won && !them.won) wins.others++;
    }
    if (me.score === null || them.score === null) continue;
    const places = ranks(play.players, play.scoring, play.sheet);
    const [mine, theirs] = [places.get(me.id), places.get(them.id)];
    if (mine === undefined || theirs === undefined) continue;
    // The result someone confirmed goes before what the scores say.
    const ahead = me.won !== them.won ? (me.won ? -1 : 1) : mine - theirs;
    result.higher.of++;
    result.higher[ahead < 0 ? 'me' : ahead > 0 ? 'them' : 'level']++;
  }
  return result;
}
