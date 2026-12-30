import { suggestWinners, ranks } from './play-result';
import { parseScore } from './parse-score';
import { Play, PlayPlayer, PlaySheet, SheetRow } from './play.types';
import {
  addRound, changeRows, cleanRow, copyForPlay, fixNeeds, needFor, newRow, problemWith, removeLastRound, roundTotal, rowText, setValue, sheetKey, toggleRow, totalOf, withSheet,
} from './scoresheet';

const row = (id: string, over: Partial<SheetRow> = {}): SheetRow => ({ ...newRow(id), id, ...over });
const player = (id: string, over: Partial<PlayPlayer> = {}): PlayPlayer => ({ id, guestId: null, isMe: false, name: id, score: null, team: null, won: false, ...over });
const play = (players = [player('a'), player('b')], over: Partial<Play> = {}): Play => ({
  id: 'p', status: 'in_progress', bggId: 1, placeholderId: null, gameName: 'X', playedOn: '2026-12-22', setupStartedAt: null, gameStartedAt: null,
  endedAt: null, pauses: [], scoring: 'highest', coopResult: null, players, notes: null, updatedAt: '', ...over,
});
const sheet = (rows: SheetRow[], over: Partial<PlaySheet> = {}): PlaySheet => ({ rows, rounds: 1, off: [], values: {}, ...over });
const birds = row('birds');
const cities = row('cities', { kind: 'count', points: 2 });
const road = row('road', { kind: 'choice', optional: true, options: [{ id: 'n', label: 'No', points: 0 }, { id: 'y', label: 'Yes', points: 2 }] });
const tie = row('tie', { kind: 'tiebreak' });
const hand = row('hand', { perRound: true });
const scores = (p: Play) => p.players.map(x => x.score);

describe('adding up a scoresheet', () => {
  it('adds each kind of row, and leaves tie-breakers out', () => {
    const s = sheet([birds, cities, road, tie], { values: { a: { birds: [-3.5], cities: [4], road: ['y'], tie: [9] }, b: { tie: [1] } } });
    expect([totalOf(s, 'a'), totalOf(s, 'b'), totalOf(s, 'c')]).toEqual([6.5, null, null]);
  });

  it('keeps two decimals exact', () => {
    expect(totalOf(sheet([birds, row('x')], { values: { a: { birds: [0.1], x: [0.2] } } }), 'a')).toBe(0.3);
  });

  it('counts zero as filled in', () => {
    expect(totalOf(sheet([birds], { values: { a: { birds: [0] } } }), 'a')).toBe(0);
  });

  it('adds rounds, and rows outside them once', () => {
    const s = sheet([hand, birds], { rounds: 2, values: { a: { hand: [5, -2, 100], birds: [10, 50] } } });
    expect(totalOf(s, 'a')).toBe(13);
    expect([roundTotal(s, 'a', 0), roundTotal(s, 'a', 1)]).toEqual([5, -2]);
  });

  it('writes the score with each value, and clears it with the last one', () => {
    const s = copyForPlay({ scoring: 'highest', rows: [birds, cities] });
    let p = setValue(play(), s, 'a', birds, 0, 7);
    expect(scores(p)).toEqual([7, null]);
    p = setValue(p, p.sheet!, 'a', cities, 0, 3);
    expect(scores(p)).toEqual([13, null]);
    p = setValue(p, p.sheet!, 'a', birds, 0, null);
    p = setValue(p, p.sheet!, 'a', cities, 0, null);
    expect(scores(p)).toEqual([null, null]);
  });

  it('keeps a score typed before the sheet until that player’s first value', () => {
    const p = setValue(play([player('a', { score: 40 }), player('b', { score: 50 })]), sheet([birds]), 'a', birds, 0, 7);
    expect(scores(p)).toEqual([7, 50]);
  });

  it('switches an optional row off and back on with its values', () => {
    const start = setValue(setValue(play(), sheet([birds, road]), 'a', birds, 0, 1), sheet([birds, road], { values: { a: { birds: [1] } } }), 'a', road, 0, 'y');
    const off = toggleRow(start, start.sheet!, 'road');
    expect([scores(start)[0], scores(off)[0], scores(toggleRow(off, off.sheet!, 'road'))[0]]).toEqual([3, 1, 3]);
  });

  it('adds and removes rounds, never the first', () => {
    let p = setValue(play(), sheet([hand]), 'a', hand, 0, 5);
    p = addRound(p, p.sheet!);
    p = setValue(p, p.sheet!, 'a', hand, 1, 6);
    expect(scores(p)[0]).toBe(11);
    p = removeLastRound(p, p.sheet!);
    expect([scores(p)[0], p.sheet!.rounds, p.sheet!.values['a']['hand']]).toEqual([5, 1, [5]]);
    expect(removeLastRound(p, p.sheet!)).toBe(p);
  });

  it('starts with the optional rows left out last time', () => {
    expect(copyForPlay({ scoring: 'highest', rows: [birds, road] }, ['road', 'birds', 'gone']).off).toEqual(['road']);
  });
});

describe('a row that needs another', () => {
  const flood = row('flood', { perRound: true });
  const nile = row('nile', { perRound: true, needs: needFor(flood) });
  const total = (rows: SheetRow[], a: PlaySheet['values'][string], over: Partial<PlaySheet> = {}) => totalOf(sheet(rows, { values: { a }, ...over }), 'a');

  it('scores nothing without it, and everything with it', () => {
    expect(total([nile, flood], { nile: [4] })).toBe(0);
    expect(total([nile, flood], { nile: [4], flood: [0] })).toBe(0);
    expect(total([nile, flood], { nile: [4], flood: [1] })).toBe(5);
  });

  it('changes the total when only the needed row is filled in', () => {
    let p = setValue(play(), sheet([nile, flood]), 'a', nile, 0, 4);
    expect(scores(p)[0]).toBe(0);
    p = setValue(p, p.sheet!, 'a', flood, 0, 2);
    expect(scores(p)[0]).toBe(6);
  });

  it('looks at the same round, or at all of them when it is filled in once', () => {
    const values = { nile: [4, 5], flood: [null, 1] };
    expect(total([nile, flood], values, { rounds: 2 })).toBe(6);
    expect(total([row('bonus', { needs: { ...needFor(flood), atLeast: 3 } }), flood], { bonus: [10], flood: [1, 2] }, { rounds: 2 })).toBe(13);
  });

  it('can need one of a row’s choices', () => {
    const rows = [row('inns', { needs: needFor(road) }), road];
    expect([total(rows, { inns: [4], road: ['n'] }), total(rows, { inns: [4], road: ['y'] })]).toEqual([0, 6]);
    expect(problemWith([{ ...rows[0], needs: { ...needFor(road), options: [] } }, road])).toContain('Pick which choice');
  });

  it('always scores when the needed row isn’t used in the play or isn’t there', () => {
    expect(total([row('inns', { needs: needFor(road) }), road], { inns: [4] }, { off: ['road'] })).toBe(4);
    expect(total([nile], { nile: [4] })).toBe(4);
  });

  it('loses its link with the needed row, and starts it over when that changes kind', () => {
    expect(fixNeeds([nile], [nile, flood])[0].needs).toBeNull();
    expect(fixNeeds([nile, { ...road, id: 'flood' }], [nile, flood])[0].needs).toMatchObject({ options: ['y'] });
    expect(cleanRow({ ...nile, kind: 'tiebreak' }).needs).toBeNull();
  });

  it('says so, and makes a different sheet', () => {
    expect(rowText(nile, [nile, flood])).toBe('every round · only if flood is at least 1');
    const key = (rows: SheetRow[]) => sheetKey({ scoring: 'highest', rows });
    expect(key([nile, flood])).not.toBe(key([{ ...nile, needs: null }, flood]));
    expect(key([{ ...nile, needs: needFor({ ...flood, id: 'f2' }) }, { ...flood, id: 'f2' }])).toBe(key([nile, flood]));
  });
});

describe('the number of rounds', () => {
  it('is what a play starts with, if a row uses rounds', () => {
    expect(copyForPlay({ scoring: 'highest', rows: [hand], rounds: 3 }).rounds).toBe(3);
    expect(copyForPlay({ scoring: 'highest', rows: [birds], rounds: 3 }).rounds).toBe(1);
    expect(copyForPlay({ scoring: 'highest', rows: [hand] }).rounds).toBe(1);
  });

  it('never drops a filled-in round when lowered', () => {
    const used = sheet([hand], { rounds: 5, values: { a: { hand: [1, null, 2, null, null] } } });
    expect([changeRows(used, [hand], 2).sheet.rounds, changeRows(used, [hand], 4).sheet.rounds, changeRows(used, [hand]).sheet.rounds]).toEqual([3, 4, 5]);
  });
});

describe('ties', () => {
  const tied = (values: PlaySheet['values'], rows = [birds, tie], scoring: Play['scoring'] = 'highest', players = [player('a', { score: 5 }), player('b', { score: 5 })]) =>
    [...suggestWinners(players, scoring, sheet(rows, { values }))].sort();

  it('are decided by the tie-breaker, highest or lowest', () => {
    const values = { a: { tie: [2] }, b: { tie: [3] } };
    expect(tied(values)).toEqual(['b']);
    expect(tied(values, [{ ...tie, lowestWins: true }])).toEqual(['a']);
    expect(tied(values, [birds, tie], 'lowest')).toEqual(['b']);
  });

  it('go on to the next tie-breaker, and stay when one is empty', () => {
    const second = row('second', { kind: 'tiebreak' });
    expect(tied({ a: { tie: [2], second: [1] }, b: { tie: [2], second: [0] } }, [tie, second])).toEqual(['a']);
    expect(tied({ a: { tie: [2], second: [1] }, b: { second: [0] } }, [tie, second])).toEqual(['a', 'b']);
  });

  it('never put a lower score first', () => {
    const players = [player('a', { score: 6 }), player('b', { score: 5 })];
    expect(Object.fromEntries(ranks(players, 'highest', sheet([tie], { values: { a: { tie: [0] }, b: { tie: [9] } } })))).toEqual({ a: 1, b: 2 });
  });

  it('between teams use the team’s sum', () => {
    const players = [player('a', { score: 5, team: 'X' }), player('b', { score: 5, team: 'Y' }), player('c', { score: 0, team: 'X' })];
    expect(tied({ a: { tie: [1] }, c: { tie: [3] }, b: { tie: [2] } }, [tie], 'teams', players)).toEqual(['a', 'c']);
  });
});

describe('changing a sheet a play uses', () => {
  const values = { a: { birds: [4], road: ['y'], hand: [1, 2] } };
  const used = sheet([birds, road, hand], { rounds: 2, off: ['road'], values });

  it('keeps values of renamed and added rows', () => {
    const { sheet: next, lost } = changeRows(used, [{ ...birds, name: 'Fowl' }, road, hand, row('new')]);
    expect(lost).toEqual([]);
    expect(next).toMatchObject({ rounds: 2, off: ['road'], values });
  });

  it('names the rows that lose values', () => {
    const { sheet: next, lost } = changeRows(used, [{ ...road, options: [road.options[0], { id: 'z', label: 'Z', points: 1 }] }, { ...hand, perRound: false }]);
    expect(lost.sort()).toEqual(['birds', 'hand', 'road']);
    expect(next.rounds).toBe(1);
    expect(next.values['a']).toEqual({ road: [null], hand: [1] });
  });

  it('updates the totals', () => {
    const p = withSheet(play([player('a', { score: 7 })]), used, changeRows(used, [birds]).sheet);
    expect(scores(p)).toEqual([4]);
  });
});

describe('checking a sheet', () => {
  it('says what is missing', () => {
    expect(problemWith([])).toContain('at least one row');
    expect(problemWith([row('')])).toBe('Row 1 needs a name.');
    expect(problemWith([row('x', { kind: 'count' })])).toContain('points per item');
    expect(problemWith([row('x', { kind: 'choice' })])).toContain('two choices');
    expect(problemWith([tie])).toBe('Add a row that scores points.');
    expect(problemWith([birds, cities, road, tie, hand])).toBe('');
  });

  it('drops settings the kind doesn’t use', () => {
    expect(cleanRow({ ...road, name: ' A ', kind: 'tiebreak', perRound: true, points: 3 })).toMatchObject({ name: 'A', perRound: false, points: null, options: [] });
  });

  it('sees two sheets as the same whatever their ids', () => {
    expect(sheetKey({ scoring: 'highest', rows: [{ ...birds, id: '1' }] })).toBe(sheetKey({ scoring: 'highest', rows: [birds] }));
    expect(sheetKey({ scoring: 'lowest', rows: [birds] })).not.toBe(sheetKey({ scoring: 'highest', rows: [birds] }));
  });

  it('reads scores as typed', () => {
    expect(['', '-', '-3', '1,5', '−2', '-0', 'x', '1.234'].map(parseScore)).toEqual([null, null, -3, 1.5, -2, 0, 'invalid', 'invalid']);
  });
});
