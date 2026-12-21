import { Play, PlayPlayer } from './play.types';
import { applyResult, ranks, suggestWinners, teamTotals } from './play-result';

const player = (id: string, score: number | null, team: string | null = null): PlayPlayer => ({
  id,
  guestId: null,
  isMe: false,
  name: id,
  score,
  team,
  won: false,
});

const players = [player('a', 87), player('b', 81), player('c', 87), player('d', null)];

describe('play results', () => {
  it('ranks the highest score first, with ties sharing a rank and unscored players unranked', () => {
    expect(Object.fromEntries(ranks(players, 'highest'))).toEqual({ a: 1, c: 1, b: 3 });
  });

  it('ranks the lowest score first', () => {
    expect(Object.fromEntries(ranks(players, 'lowest'))).toEqual({ b: 1, a: 2, c: 2 });
  });

  it('gives no ranks for co-op or no scores', () => {
    expect(ranks(players, 'coop').size).toBe(0);
    expect(ranks(players, 'none').size).toBe(0);
  });

  it('suggests everyone ranked first', () => {
    expect([...suggestWinners(players, 'highest')].sort()).toEqual(['a', 'c']);
    expect([...suggestWinners(players, 'lowest')]).toEqual(['b']);
    expect(suggestWinners(players, 'coop').size).toBe(0);
    expect(suggestWinners(players, 'none').size).toBe(0);
    expect(suggestWinners([player('a', null)], 'highest').size).toBe(0);
  });

  it('totals teams and suggests the best team', () => {
    const teamed = [player('a', 10, 'Red'), player('b', 5, 'Blue'), player('c', 2, 'Red'), player('d', null, 'Green')];
    expect(teamTotals(teamed)).toEqual([
      { team: 'Red', total: 12 },
      { team: 'Blue', total: 5 },
      { team: 'Green', total: null },
    ]);
    expect([...suggestWinners(teamed, 'teams')].sort()).toEqual(['a', 'c']);
  });

  it('stores the confirmed result on every player', () => {
    const base = { players, scoring: 'highest', coopResult: null } as unknown as Play;
    const won = applyResult(base, new Set(['b']), null).players.map(p => p.won);
    expect(won).toEqual([false, true, false, false]);
    const coop = applyResult({ ...base, scoring: 'coop' }, new Set(['a']), 'won');
    expect(coop.coopResult).toBe('won');
    expect(coop.players.every(p => p.won)).toBe(true);
    const lost = applyResult({ ...base, scoring: 'coop' }, new Set(), 'lost');
    expect(lost.players.some(p => p.won)).toBe(false);
  });
});
