import { findDuplicates, looksSame, onlyIn } from './duplicates';
import { HistoryPlay, PlayPlayer, SharedPlay } from './play.types';

const player = (over: Partial<PlayPlayer> = {}): PlayPlayer => ({
  id: crypto.randomUUID(), userId: null, guestId: null, isMe: false, name: 'X', score: null, team: null, won: false, ...over,
});
const play = (over: Partial<HistoryPlay> = {}): HistoryPlay => ({
  id: crypto.randomUUID(), status: 'finished', bggId: 1, placeholderId: null, gameName: 'Wingspan', playedOn: '2026-12-21',
  setupStartedAt: null, gameStartedAt: null, endedAt: null, pauses: [], scoring: 'none', coopResult: null,
  players: [player({ isMe: true }), player({ userId: 'B' })], notes: null, createdAt: '2026-12-21T20:00:00.000Z', updatedAt: '', ...over,
});
const theirs = (over: Partial<SharedPlay> = {}): SharedPlay => ({
  ...play({ players: [player({ userId: 'B' }), player({ isMe: true })] }), userId: 'B', loggedBy: 'Bo', photos: [], ...over,
});
const at = (hour: number) => new Date(Date.UTC(2026, 11, 21, hour)).toISOString();
const none = new Map<string, string>();
const same = (a: HistoryPlay, b: HistoryPlay, linked = none) => looksSame(a, b, 'A', linked);

describe('likely duplicates', () => {
  it('matches the same game, evening and people logged by two people', () => {
    expect(same(play(), theirs())).toBe(true);
  });

  it.each([
    ['another game', { bggId: 2 }],
    ['a placeholder game', { bggId: null }],
    ['another evening', { playedOn: '2026-12-23', createdAt: '2026-12-23T20:00:00.000Z' }],
    ['another number of players', { players: [player({ isMe: true })] }],
    ['someone else in it', { players: [player({ userId: 'C' }), player({ isMe: true })] }],
    ['the same logger', { userId: 'A' }],
  ])('leaves out %s', (_, over) => {
    expect(same(play(), theirs(over))).toBe(false);
  });

  it('matches a night that passes midnight', () => {
    expect(same(play({ gameStartedAt: at(23), endedAt: at(25) }), theirs({ playedOn: '2026-12-22', createdAt: at(25) }))).toBe(true);
  });

  it('tells two timed rounds in one evening apart', () => {
    const first = play({ gameStartedAt: at(18), endedAt: at(19) });
    expect(same(first, theirs({ gameStartedAt: at(20), endedAt: at(21) }))).toBe(false);
    expect(same(first, theirs({ gameStartedAt: at(18), endedAt: at(20) }))).toBe(true);
  });

  it('lets a guest stand for an account only the other copy knows', () => {
    const three = theirs({ players: [player({ userId: 'B' }), player({ isMe: true }), player({ userId: 'C' })] });
    const guest = player({ guestId: 'g' });
    const mine = play({ players: [player({ isMe: true }), player({ userId: 'B' }), guest] });
    expect(same(mine, three)).toBe(true);
    expect(same(mine, three, new Map([['g', 'C']]))).toBe(true);
    expect(same(mine, three, new Map([['g', 'D']]))).toBe(false);
  });

  it('asks about the user’s own copy first, and not again once answered', () => {
    const [mine, bo, cy] = [play(), theirs({ id: 'b' }), theirs({ id: 'c', userId: 'C', loggedBy: 'Cy' })];
    const found = findDuplicates([mine], [bo, cy], new Set(), 'A', none);
    expect(found.map(d => [d.mine?.id ?? d.other?.id, d.theirs.id])).toEqual([[mine.id, 'b'], [mine.id, 'c'], ['c', 'b']]);
    expect(findDuplicates([], [bo, cy], new Set(['b:c']), 'A', none)).toEqual([]);
  });

  it('says what only one copy has', () => {
    const full = play({ gameStartedAt: at(18), endedAt: at(19), notes: 'n', players: [player({ score: 3 })] });
    expect(onlyIn(full, 2, theirs())).toEqual(['scores', 'times', 'notes', '2 photos']);
    expect(onlyIn(play(), 0, full)).toEqual([]);
    const sheet = { rows: [], rounds: 1, off: [], values: {} };
    expect(onlyIn({ ...full, sheet }, 0, { ...full, notes: null })).toEqual(['scoresheet', 'notes']);
  });
});
