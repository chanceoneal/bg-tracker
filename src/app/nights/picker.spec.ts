import { makeGame } from '../collection/testing';
import { CollectionEntry } from '../collection/collection.types';
import { HistoryPlay } from '../plays/play.types';
import { Night, NightPerson } from './night.types';
import { NO_FILTERS, Table, applyFilters, blocking, fitsWith, pickRandom, tonight, weightOf } from './picker';

const entry = (bggId: number, name: string, list: CollectionEntry['list'] = 'owned', kind: 'base' | 'expansion' = 'base'): CollectionEntry => ({
  id: `${bggId}${list}`, bggId, name, kind, list, updatedAt: '',
});
const theirs = (friendId: string, e: CollectionEntry) => ({ ...e, id: friendId + e.id, friendId });
const person = (userId: string | null, name = userId ?? 'Guest'): NightPerson => ({ id: name, nightId: 'n', userId, name, sharesLists: null, updatedAt: '' });
const night = (over: Partial<Night> = {}): Night => ({
  id: 'n', hostUserId: 'B', startedBy: 'A', startedAt: '', endedAt: null, lastActivityAt: '', plays: [], updatedAt: '',
  people: [person('A'), person('B'), person(null)], games: [], ...over,
});
const brought = (bggId: number, name: string, kind: 'base' | 'expansion' = 'base') => ({ id: `g${bggId}`, nightId: 'n', bggId, name, kind, ownerId: 'A', updatedAt: '' });
const table = (over: Partial<Table> = {}): Table => ({
  night: night(), me: 'A', shown: new Set(['B']), mine: [], theirs: [], games: new Map(), myRatings: [], theirRatings: [], history: [], ...over,
});
const games = (...list: ReturnType<typeof makeGame>[]) => new Map(list.map(g => [g.bggId, g]));
const timed = (bggId: number, minutes: number | null): HistoryPlay => ({
  id: `${bggId}-${minutes}`, status: 'finished', bggId, placeholderId: null, gameName: '', playedOn: '2026-12-01', setupStartedAt: null,
  gameStartedAt: minutes === null ? null : '2026-12-01T20:00:00.000Z',
  endedAt: minutes === null ? null : new Date(Date.parse('2026-12-01T20:00:00.000Z') + minutes * 60_000).toISOString(),
  pauses: [], scoring: 'none', coopResult: null, players: [], notes: null, updatedAt: '',
});
const names = (list: { name: string }[]) => list.map(g => g.name);

describe('tonight’s games', () => {
  const mine = [entry(1, 'Mine')];
  const others = [theirs('B', entry(2, 'Host’s')), theirs('B', entry(3, 'Only wished', 'wishlist'))];

  it('are the host’s shelf and the games brought, each once', () => {
    const got = tonight(table({ mine, theirs: others, night: night({ games: [brought(1, 'Mine'), brought(2, 'Host’s')] }) }));
    expect(names(got).sort()).toEqual(['Host’s', 'Mine']);
  });

  it('are the starter’s when the host has no account', () => {
    expect(names(tonight(table({ mine, theirs: others, night: night({ hostUserId: null }) })))).toEqual(['Mine']);
  });

  it('leave out a host’s shelf this phone may not see', () => {
    expect(tonight(table({ mine, theirs: others, shown: new Set() }))).toEqual([]);
  });

  it('count an expansion under a base game someone else brought, and never alone', () => {
    const catalog = games(makeGame(10, 'Catan', { minPlayers: 3, maxPlayers: 4 }), makeGame(11, 'Catan 5–6', { kind: 'expansion', minPlayers: 5, maxPlayers: 6, baseGames: [{ bggId: 10, name: 'Catan' }] }));
    const shelf = [theirs('B', entry(11, 'Catan 5–6', 'owned', 'expansion'))];
    expect(tonight(table({ theirs: shelf, games: catalog }))).toEqual([]);
    const [catan] = tonight(table({ theirs: shelf, games: catalog, night: night({ games: [brought(10, 'Catan')] }) }));
    expect([fitsWith(catan, 4), fitsWith(catan, 5), fitsWith(catan, 7), fitsWith(catan, 2)]).toEqual(['', 'Catan 5–6', null, null]);
  });

  it('average the ratings of the people there, shown to this phone', () => {
    const rating = (friendId: string, value: number) => ({ id: friendId, friendId, bggId: 1, rating: value, updatedAt: '' });
    const base = table({
      night: night({ hostUserId: 'A', people: [person('A'), person('B'), person('C')] }), mine,
      myRatings: [{ id: 'r', bggId: 1, rating: 9, ratedAt: '', updatedAt: '' }],
      // C is there but not shown; D is a friend who isn't there.
      theirRatings: [rating('B', 6), rating('C', 1), rating('D', 1)], shown: new Set(['B', 'D']),
    });
    expect(tonight(base)[0].rating).toEqual({ average: 7.5, count: 2 });
    expect(tonight({ ...base, shown: new Set(['B', 'C', 'D']) })[0].rating).toEqual({ average: 16 / 3, count: 3 });
    expect(tonight({ ...base, myRatings: [], theirRatings: [] })[0].rating).toBeNull();
  });

  it('use the average of timed plays, else BoardGameGeek’s time', () => {
    const base = table({ night: night({ hostUserId: 'A' }), mine, games: games(makeGame(1, 'Mine', { minTime: 30, maxTime: 90, playingTime: 90 })) });
    expect(tonight(base)[0].time).toEqual({ minutes: 90, ours: false });
    expect(tonight({ ...base, history: [timed(1, null)] })[0]).toMatchObject({ time: { minutes: 90, ours: false }, playedBefore: true });
    expect(tonight({ ...base, history: [timed(1, 40), timed(1, 61), timed(1, null), timed(2, 5)] })[0].time).toEqual({ minutes: 51, ours: true });
  });

  it('come most wanted first, then best rated, then by name', () => {
    const rate = (bggId: number, rating: number) => ({ id: `r${bggId}`, bggId, rating, ratedAt: '', updatedAt: '' });
    const got = tonight(table({
      night: night({ hostUserId: 'A' }),
      mine: [entry(1, 'Zed'), entry(2, 'Bee'), entry(3, 'Ace'), entry(4, 'Low'), entry(4, 'Low', 'want_to_play')],
      theirs: [theirs('B', entry(4, 'Low', 'want_to_play'))], myRatings: [rate(1, 9), rate(4, 2)],
    }));
    expect(names(got)).toEqual(['Low', 'Zed', 'Ace', 'Bee']);
    expect(got[0].wantedBy).toBe(2);
  });
});

describe('filters', () => {
  const pool = tonight(table({
    night: night({ hostUserId: 'A', plays: [{ id: 'p', bggId: 1, gameName: 'Quick', status: 'finished', userId: 'A', loggedBy: 'A' }] }),
    mine: [entry(1, 'Quick'), entry(2, 'Long'), entry(3, 'Unknown'), entry(2, 'Long', 'want_to_play')],
    games: games(
      makeGame(1, 'Quick', { minPlayers: 2, maxPlayers: 4, playingTime: 30, weight: 1.9 }),
      makeGame(2, 'Long', { minPlayers: 1, maxPlayers: 5, playingTime: 120, weight: 3.1 }),
    ),
    myRatings: [{ id: 'r', bggId: 1, rating: 7, ratedAt: '', updatedAt: '' }], history: [timed(1, null)],
  }));
  const run = (filters: Partial<typeof NO_FILTERS>, count: number | null = null) => {
    const { matches, unsure } = applyFilters(pool, { ...NO_FILTERS, ...filters }, count);
    return [names(matches).sort(), unsure.map(u => [u.game.name, ...u.missing])];
  };

  it('match at their limits, and set aside games with a detail missing', () => {
    expect(run({})).toEqual([['Long', 'Quick', 'Unknown'], []]);
    expect(run({}, 4)).toEqual([['Long', 'Quick'], [['Unknown', 'players']]]);
    expect(run({}, 5)).toEqual([['Long'], [['Unknown', 'players']]]);
    expect(run({ minutes: 30 })).toEqual([['Quick'], [['Unknown', 'time']]]);
    expect(run({ minutes: 45, weights: ['light'] }, 3)).toEqual([['Quick'], [['Unknown', 'players', 'time', 'weight']]]);
    expect(run({ weights: ['light', 'heavy'] })[0]).toEqual(['Long', 'Quick']);
    expect(run({ rating: 'good' })).toEqual([['Quick'], []]);
    expect(run({ rating: 'new' })[0]).toEqual(['Long', 'Unknown']);
    expect(run({ wanted: true })).toEqual([['Long'], []]);
    expect(pool.find(g => g.name === 'Quick')!.playedTonight).toBe(true);
  });

  it('call a weight light under 2 and heavy over 3', () => {
    expect([1.99, 2, 3, 3.01].map(weightOf)).toEqual(['light', 'medium', 'medium', 'heavy']);
  });

  it('name the one that hides the most', () => {
    expect(blocking(pool, { ...NO_FILTERS, minutes: 30, wanted: true }, 3)).toEqual({ filter: 'minutes', games: 1 });
    expect(blocking(pool, { ...NO_FILTERS, players: 9 }, 3)).toEqual({ filter: 'players', games: 3 });
    expect(blocking([], NO_FILTERS, 3)).toBeNull();
  });
});

describe('picking at random', () => {
  const pool = tonight(table({ night: night({ hostUserId: 'A' }), mine: [entry(1, 'a'), entry(2, 'b'), entry(3, 'c')] }));

  it('gives every game the same chance and doesn’t repeat the last', () => {
    expect([0, 0.34, 0.99].map(r => pickRandom(pool, null, () => r)!.name)).toEqual(['a', 'b', 'c']);
    expect([0, 0.49, 0.5, 0.99].map(r => pickRandom(pool, 2, () => r)!.name)).toEqual(['a', 'a', 'c', 'c']);
    expect(pickRandom(pool.slice(0, 1), 1)!.name).toBe('a');
    expect(pickRandom([], null)).toBeNull();
  });
});
