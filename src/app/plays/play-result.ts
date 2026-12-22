import { CoopResult, Play, PlayPlayer, Scoring } from './play.types';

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

/** Standard competition ranking (1, 1, 3) of the values given; higher is better unless `lowestWins`. */
function rank(values: number[], value: number, lowestWins: boolean): number {
  return 1 + values.filter(other => (lowestWins ? other < value : other > value)).length;
}

/**
 * Player ID to rank. Highest and Lowest rank players by score; Teams ranks each player by their
 * team's total. Unscored players are unranked. Co-op and No scores have no ranks.
 */
export function ranks(players: PlayPlayer[], scoring: Scoring): Map<string, number> {
  const result = new Map<string, number>();
  if (scoring === 'highest' || scoring === 'lowest') {
    const scores = players.flatMap(p => (p.score === null ? [] : [p.score]));
    for (const p of players) if (p.score !== null) result.set(p.id, rank(scores, p.score, scoring === 'lowest'));
  } else if (scoring === 'teams') {
    const totals = teamTotals(players);
    const scored = totals.flatMap(t => (t.total === null ? [] : [t.total]));
    for (const p of players) {
      const total = totals.find(t => t.team === p.team)?.total ?? null;
      if (total !== null) result.set(p.id, rank(scored, total, false));
    }
  }
  return result;
}

/** The winners the scores point to: everyone ranked first. Co-op and No scores suggest nobody. */
export function suggestWinners(players: PlayPlayer[], scoring: Scoring): Set<string> {
  const ranked = ranks(players, scoring);
  return new Set([...ranked].filter(([, r]) => r === 1).map(([id]) => id));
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
