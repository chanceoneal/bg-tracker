import { CoopResult, Play, PlayPlayer, PlaySheet, Scoring } from './play.types';
import { tieBreakers, valueAt } from './scoresheet';

export type TeamTotal = { team: string; total: number | null };

/** Each team's summed scores, in the order teams first appear; null when nobody on it has a score. */
export function teamTotals(players: PlayPlayer[]): TeamTotal[] {
  const totals = new Map<string, number | null>();
  for (const player of players) {
    if (player.team === null) continue;
    const current = totals.get(player.team) ?? null;
    totals.set(player.team, player.score === null ? current : (current ?? 0) + player.score);
  }
  return [...totals].map(([team, total]) => ({ team, total }));
}

type Contender = { score: number; members: PlayPlayer[] };

/** Whether `a` is ahead of `b`: by score, then by each tie-breaker until one decides or is empty. */
function beats(a: Contender, b: Contender, lowestWins: boolean, sheet: PlaySheet | null | undefined): boolean {
  if (a.score !== b.score) return lowestWins ? a.score < b.score : a.score > b.score;
  if (!sheet) return false;
  for (const row of tieBreakers(sheet)) {
    const [x, y] = [a, b].map(({ members }) => {
      const values = members.map(p => valueAt(sheet, p.id, row.id, 0)).filter(v => typeof v === 'number');
      return values.length > 0 ? values.reduce((sum, v) => sum + v, 0) : null;
    });
    if (x === null || y === null) return false;
    if (x !== y) return row.lowestWins ? x < y : x > y;
  }
  return false;
}

/**
 * Player ID to rank, in standard competition ranking (1, 1, 3). A sheet's tie-breakers order equal
 * scores. Highest and Lowest rank players by score; Teams ranks each player by their
 * team's total. Unscored players are unranked. Co-op and No scores have no ranks.
 */
export function ranks(players: PlayPlayer[], scoring: Scoring, sheet?: PlaySheet | null): Map<string, number> {
  const result = new Map<string, number>();
  const place = (all: Contender[], lowestWins: boolean) => {
    for (const one of all) {
      const rank = 1 + all.filter(other => beats(other, one, lowestWins, sheet)).length;
      for (const p of one.members) result.set(p.id, rank);
    }
  };
  if (scoring === 'highest' || scoring === 'lowest') {
    place(players.flatMap(p => (p.score === null ? [] : [{ score: p.score, members: [p] }])), scoring === 'lowest');
  } else if (scoring === 'teams') {
    const teams = teamTotals(players);
    place(teams.flatMap(t => (t.total === null ? [] : [{ score: t.total, members: players.filter(p => p.team === t.team) }])), false);
  }
  return result;
}

/** The winners the scores point to: everyone ranked first. Co-op and No scores suggest nobody. */
export function suggestWinners(players: PlayPlayer[], scoring: Scoring, sheet?: PlaySheet | null): Set<string> {
  const ranked = ranks(players, scoring, sheet);
  return new Set([...ranked].filter(([, r]) => r === 1).map(([id]) => id));
}

/** Changes how the play is won. That clears the result, and splits the players into teams or out of them. */
export function withScoring(play: Play, scoring: Scoring): Play {
  if (play.scoring === scoring) return play;
  const players = play.players.map((p, i) => ({
    ...p,
    won: false,
    team: scoring === 'teams' ? (p.team ?? `Team ${(i % 2) + 1}`) : null,
  }));
  return { ...play, scoring, coopResult: null, players };
}

/** Stores the result the user confirmed on every player. */
export function applyResult(play: Play, winners: ReadonlySet<string>, coopResult: CoopResult | null): Play {
  if (play.scoring === 'coop') {
    return { ...play, coopResult, players: play.players.map(p => ({ ...p, won: coopResult === 'won' })) };
  }
  return { ...play, coopResult: null, players: play.players.map(p => ({ ...p, won: winners.has(p.id) })) };
}

/** Whether the play is ranked by its players' scores, so it shows score fields. */
export const showsScores = (scoring: Scoring) => scoring !== 'none';
