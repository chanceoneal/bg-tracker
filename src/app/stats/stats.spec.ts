import { findDuplicates } from '../plays/duplicates';
import { HistoryPlay, PlayPlayer, SharedPlay } from '../plays/play.types';
import { Filters, NO_FILTERS, PAGE, activeCount, daysOf, filterPlays, fromParams, gameKey, toParams } from './filters';
import { best, byGame, headToHead, overTime, scoresOf, summarize, winRates, withoutCopies } from './stats';

const person = (id: string, over: Partial<PlayPlayer> = {}): PlayPlayer => ({
  id, userId: null, guestId: null, isMe: false, name: id, score: null, team: null, won: false, ...over,
});
const me = (over: Partial<PlayPlayer> = {}) => person('me', { isMe: true, name: 'Ann', ...over });
const sam = (over: Partial<PlayPlayer> = {}) => person('sam', { userId: 'S', name: 'Sam', ...over });
const kim = (over: Partial<PlayPlayer> = {}) => person('kim', { guestId: 'K', name: 'Kim', ...over });
let count = 0;
const play = (over: Partial<HistoryPlay> = {}): HistoryPlay => ({
  id: `play-${count++}`, status: 'finished', bggId: 1, placeholderId: null, gameName: 'Wingspan', playedOn: '2026-12-21',
  setupStartedAt: null, gameStartedAt: null, endedAt: null, pauses: [], scoring: 'highest', coopResult: null,
  players: [me(), sam()], notes: null, createdAt: '2026-12-21T20:00:00.000Z', updatedAt: '', ...over,
});
const shared = (userId: string, over: Partial<HistoryPlay> = {}) => ({ ...play(over), userId, loggedBy: userId, photos: [] }) as SharedPlay;
const won = { won: true };
const people = { me: 'A', linked: new Map<string, string>() };
const today = '2026-12-22';
const filters = (over: Partial<Filters>): Filters => ({ ...NO_FILTERS, ...over });

describe('what counts', () => {
  const wins = (...plays: HistoryPlay[]) => summarize(plays).wins;

  it('counts wins only in plays against each other with a result', () => {
    expect(wins(
      play({ players: [me(won), sam()] }),
      play({ players: [me(), sam(won)] }),
      play(), // no result
      play({ players: [me(won)] }), // solo
      play({ scoring: 'coop', coopResult: 'won', players: [me(won), sam(won)] }),
      play({ scoring: 'none', players: [me(won), sam()] }), // a quick log with a winner
    )).toEqual({ won: 2, of: 3 });
  });

  it('counts a shared win and a team win', () => {
    expect(wins(play({ players: [me(won), sam(won)] }))).toEqual({ won: 1, of: 1 });
    expect(wins(play({ scoring: 'teams', players: [me({ team: 'X', won: true }), sam({ team: 'X', won: true }), kim({ team: 'Y' })] }))).toEqual({ won: 1, of: 1 });
  });

  it('counts co-op on its own, without the plays nobody gave a result', () => {
    const coop = (coopResult: 'won' | 'lost' | null) => play({ scoring: 'coop', coopResult, players: [me({ won: coopResult === 'won' }), sam()] });
    expect(summarize([coop('won'), coop('lost'), coop(null)])).toMatchObject({ plays: 3, coop: { won: 1, of: 2 }, wins: { of: 0 } });
  });

  it('leaves out plays the user wasn’t in', () => {
    expect(summarize([play({ players: [sam(won), kim()] })])).toMatchObject({ plays: 0, games: 0, wins: { won: 0, of: 0 } });
  });

  it('adds up timed plays, and setup on its own', () => {
    const at = (minute: number) => new Date(Date.UTC(2026, 11, 21, 20, minute)).toISOString();
    const timed = play({ setupStartedAt: at(0), gameStartedAt: at(10), endedAt: at(50), pauses: [{ start: at(20), end: at(30) }] });
    expect(summarize([timed, play()])).toMatchObject({
      time: { total: 1800, average: 1800, timed: 1 },
      setup: { average: 600, timed: 1 },
    });
  });
});

describe('plays logged twice', () => {
  const remaining = (own: HistoryPlay[], theirs: SharedPlay[]) =>
    withoutCopies([...own, ...theirs], findDuplicates(own, theirs, new Set(), 'A', new Map())).map(p => p.id);
  const three = [me(), sam(), person('bo', { userId: 'B' })];

  it('keeps the user’s copy, whoever else logged it', () => {
    const own = play({ players: three });
    expect(remaining([own], [shared('S', { players: three }), shared('B', { players: three })])).toEqual([own.id]);
  });

  it('keeps one of two friends’ copies', () => {
    expect(remaining([], [shared('S', { players: three }), shared('B', { players: three })])).toHaveLength(1);
  });

  it('keeps two rounds of one evening that both logged', () => {
    const own = [play(), play()];
    expect(remaining(own, [shared('S'), shared('S')])).toEqual(own.map(p => p.id));
    expect(remaining([own[0]], [shared('S'), shared('S')])).toHaveLength(2);
  });
});

describe('games', () => {
  it('ranks by plays, and win rates only with enough results', () => {
    const wingspan = [won, won, {}].map(w => play({ players: [me(w), sam(w === won ? {} : won)] }));
    const once = play({ bggId: 2, gameName: 'Root', players: [me(won), sam()] });
    const games = byGame([once, ...wingspan]);
    expect(games.map(g => [g.name, g.plays])).toEqual([['Wingspan', 3], ['Root', 1]]);
    expect(winRates(games)).toMatchObject({ games: [{ name: 'Wingspan', wins: { won: 2, of: 3 } }], tooFew: 1 });
  });

  it('tells placeholders and friends’ made-up games apart', () => {
    const made = (userId: string, gameName: string) => gameKey(shared(userId, { bggId: null, gameName }));
    expect(gameKey(play({ bggId: null, placeholderId: 'x' }))).toBe('px');
    expect(made('S', 'Homebrew')).toBe(made('S', 'homebrew '));
    expect(made('S', 'Homebrew')).not.toBe(made('B', 'Homebrew'));
  });
});

describe('scores', () => {
  const scored = (mine: number | null, theirs: number | null, over: Partial<HistoryPlay> = {}) =>
    play({ players: [me({ score: mine }), sam({ score: theirs })], ...over });

  it('gives average, highest and lowest, oldest first, with negatives', () => {
    const scores = scoresOf([scored(-4, 20), scored(10, null), scored(null, 5)])!;
    expect(scores.mine.map(m => m.score)).toEqual([10, -4]);
    expect(scores.me).toEqual({ average: 3, highest: 10, lowest: -4, count: 2 });
    expect(scores.everyone).toMatchObject({ highest: 20, lowest: -4, count: 4 });
  });

  it('takes the lowest as best where the lowest wins', () => {
    const { me: mine, scoring } = scoresOf([scored(3, 9, { scoring: 'lowest' }), scored(8, 2, { scoring: 'lowest' })])!;
    expect(best(mine!, scoring)).toBe(3);
    expect(best(mine!, 'highest')).toBe(8);
    expect(best(mine!, 'coop')).toBeNull();
  });

  it('uses only plays won the latest way', () => {
    expect(scoresOf([scored(3, 9, { scoring: 'lowest' }), scored(80, 70)])).toMatchObject({ scoring: 'lowest', otherWay: 1, me: { count: 1 } });
  });

  it('has none without scores', () => {
    expect(scoresOf([play()])).toBeNull();
  });
});

describe('head-to-head', () => {
  const against = (...plays: HistoryPlay[]) => headToHead(plays, 'uS', people);

  it('counts who won, a shared win for both, and others', () => {
    expect(against(
      play({ players: [me(won), sam()] }),
      play({ players: [me(won), sam(won)] }),
      play({ players: [me(), sam(), kim(won)] }),
      play(),
      play({ players: [me(won), kim()] }),
    )).toMatchObject({ plays: 4, wins: { me: 2, them: 1, both: 1, others: 1, of: 3 } });
  });

  it('counts who finished higher, also when a third person won', () => {
    expect(against(
      play({ players: [me({ score: 5 }), sam({ score: 3 }), kim({ score: 9, won: true })] }),
      play({ scoring: 'lowest', players: [me({ score: 5 }), sam({ score: 3, won: true })] }),
      play({ players: [me({ score: 5 }), sam({ score: 5 })] }),
      play({ players: [me({ score: 5 }), sam()] }),
    ).higher).toEqual({ me: 1, them: 1, level: 1, of: 3 });
  });

  it('puts the stored winner first, whatever the scores', () => {
    expect(against(play({ players: [me({ score: 1, won: true }), sam({ score: 9 })] })).higher).toMatchObject({ me: 1, them: 0 });
  });

  it('uses the scoresheet’s tie-breakers', () => {
    const row = { id: 't', name: 'Eggs', kind: 'tiebreak' as const, perRound: false, optional: false, points: null, options: [], lowestWins: false };
    const sheet = { rows: [row], rounds: 1, off: [], values: { me: { t: [1] }, sam: { t: [4] } } };
    expect(against(play({ sheet, players: [me({ score: 5 }), sam({ score: 5 }), kim({ score: 7, won: true })] })).higher).toMatchObject({ them: 1, level: 0 });
  });

  it('leaves out teammates and counts co-op on its own', () => {
    const teammates = play({ scoring: 'teams', players: [me({ team: 'X', won: true, score: 1 }), sam({ team: 'X', won: true, score: 2 }), kim({ team: 'Y' })] });
    const coop = play({ scoring: 'coop', coopResult: 'lost' });
    expect(against(teammates, coop)).toMatchObject({ plays: 2, wins: { of: 0 }, higher: { of: 0 }, coop: { won: 0, of: 1 } });
  });

  it('takes a linked guest for the friend', () => {
    expect(headToHead([play({ players: [me(won), kim()] })], 'uS', { me: 'A', linked: new Map([['K', 'S']]) }).wins.me).toBe(1);
  });
});

describe('filters', () => {
  const names = (plays: HistoryPlay[], over: Partial<Filters>, history = false) =>
    filterPlays(plays, filters(over), people, today, history).map(p => p.id);

  it('works out the days of each range', () => {
    expect(daysOf(filters({ range: 'year' }), today)).toEqual({ from: '2026-01-01', to: null });
    expect(daysOf(filters({ range: '12m' }), today).from).toBe('2026-01-01');
    expect(daysOf(filters({ range: '12m' }), '2026-03-31').from).toBe('2025-04-01');
  });

  it('includes both ends of a date range', () => {
    const plays = ['2026-11-30', '2026-12-01', '2026-12-05', '2026-12-06'].map(playedOn => play({ playedOn }));
    expect(names(plays, { range: 'custom', from: '2026-12-01', to: '2026-12-05' })).toEqual([plays[1].id, plays[2].id]);
  });

  it('wants everyone chosen, and nobody else when asked', () => {
    const [two, more, stranger] = [play(), play({ players: [me(), sam(), kim()] }), play({ players: [me(), sam(), person('x')] })];
    const all = [two, more, stranger];
    expect(names(all, { people: ['uS'] })).toHaveLength(3);
    expect(names(all, { people: ['uS', 'gK'] })).toEqual([more.id]);
    expect(names(all, { people: ['uS'], only: true })).toEqual([two.id]);
  });

  it('finds winners, plays with no result, and words, in History only', () => {
    const mine = play({ players: [me(won), sam()], notes: 'So close' });
    const coop = play({ scoring: 'coop', coopResult: 'won', gameName: 'Pandemic' });
    const open = play();
    const all = [mine, coop, open];
    expect(names(all, { winner: 'me' }, true)).toEqual([mine.id, coop.id]);
    expect(names(all, { winner: 'uS' }, true)).toEqual([coop.id]);
    expect(names(all, { winner: 'none' }, true)).toEqual([open.id]);
    expect(names(all, { q: 'CLOSE wing' }, true)).toEqual([mine.id]);
    expect(names(all, { q: 'close', winner: 'me' })).toHaveLength(3);
  });

  it('survives the address, and ignores nonsense there', () => {
    const set = filters({ range: 'custom', from: '2026-01-02', people: ['uS', 'gK'], only: true, game: 'g1', winner: 'me', q: 'a b', show: 100 });
    const params = toParams(set);
    expect(fromParams(name => params[name] ?? null)).toEqual(set);
    expect(toParams(NO_FILTERS)).toEqual({});
    const odd: Record<string, string> = { range: 'x', from: 'yesterday', show: '-3', only: '1' };
    expect(fromParams(name => odd[name] ?? null)).toEqual({ ...NO_FILTERS, show: PAGE });
    expect(activeCount(set, true)).toBe(4);
    expect(activeCount(set, false)).toBe(3);
  });
});

describe('plays over time', () => {
  const on = (...days: string[]) => days.map(playedOn => play({ playedOn }));

  it('fills months without plays, across a new year', () => {
    expect(overTime(on('2025-11-03', '2026-01-09', '2026-01-10'), NO_FILTERS, '2026-02-01')).toEqual([
      { key: '2025-11', plays: 1 }, { key: '2025-12', plays: 0 }, { key: '2026-01', plays: 2 }, { key: '2026-02', plays: 0 },
    ]);
  });

  it('shows every month of a preset, and one month for one', () => {
    expect(overTime(on('2026-12-01'), filters({ range: 'year' }), today)).toHaveLength(12);
    expect(overTime(on('2026-12-01'), NO_FILTERS, today)).toEqual([{ key: '2026-12', plays: 1 }]);
    expect(overTime([], NO_FILTERS, today)).toEqual([]);
  });

  it('goes by year past 24 months', () => {
    expect(overTime(on('2025-01-05'), NO_FILTERS, today)).toHaveLength(24);
    expect(overTime(on('2024-12-05', '2026-02-02'), NO_FILTERS, today)).toEqual([
      { key: '2024', plays: 1 }, { key: '2025', plays: 0 }, { key: '2026', plays: 1 },
    ]);
  });
});
