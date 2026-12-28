import { describe, expect, it } from 'vitest';
import { scoreReading, toRequest, type Expected } from '../trial/score.js';

const expected: Expected = {
  kind: 'sheet',
  rounds: 2,
  rows: [{ name: 'Birds' }, { name: 'Coins', perRound: true }],
  players: [{ name: 'Ann', total: 10, values: { Birds: 4, Coins: [6, null] } }],
};
const id = toRequest(expected).players[0]!.id;
const cell = (rowId: string, round: number, value: number, sure = true) => ({ rowId, round, value, sure });

describe('scoring the trial', () => {
  it('counts right, wrong, missed and made-up values', () => {
    const values = [cell('Birds', 0, 5, false), cell('Coins', 1, 9)];
    const score = scoreReading(expected, { players: [{ playerId: id, label: 'Ann', total: 10, values, sure: true }], problem: null });
    expect(score).toMatchObject({ expected: 4, right: 1, wrongMarked: 1, wrongUnmarked: 1, missed: 1 });
    expect(score.mistakes).toHaveLength(3);
  });

  it('counts everything as missed when nothing was read', () => {
    expect(scoreReading(expected, null)).toMatchObject({ expected: 3, right: 0, missed: 3 });
  });
});
