import { CachedGame } from '../sync/app-db';
import { View, buildRows, sortRows } from './collection-rows';
import { CollectionEntry, ListName } from './collection.types';
import { makeGame } from './testing';

const ROOT = makeGame(1, 'Root', {
  minPlayers: 2, maxPlayers: 4, minTime: 60, maxTime: 90, playingTime: 90, weight: 3.8,
  expansions: [{ bggId: 11, name: 'Riverfolk' }],
});
const RIVERFOLK = makeGame(11, 'Riverfolk', {
  kind: 'expansion', minPlayers: 1, maxPlayers: 4, playingTime: 120, weight: 4, baseGames: [{ bggId: 1, name: 'Root' }],
});
const UNDERWORLD = makeGame(12, 'Underworld', {
  kind: 'expansion', minPlayers: 5, maxPlayers: 6, baseGames: [{ bggId: 1, name: 'Root' }],
});

const entry = (game: CachedGame, list: ListName): CollectionEntry => ({
  id: `${game.bggId}-${list}`, bggId: game.bggId, name: game.name, kind: game.kind, list, updatedAt: '',
});
const stored = (...games: CachedGame[]) => new Map(games.map(g => [g.bggId, g]));
const names = (entries: CollectionEntry[], games: Map<number, CachedGame>, view: View) =>
  buildRows(entries, games, view).map(r => (r.expansionCount ? `${r.name} +${r.expansionCount}` : r.name)).sort();

describe('buildRows', () => {
  it('shows a game on two lists once in All, with both lists', () => {
    const rows = buildRows([entry(ROOT, 'owned'), entry(ROOT, 'want_to_play')], stored(ROOT), 'all');
    expect(rows).toHaveLength(1);
    expect([...rows[0].lists].sort()).toEqual(['owned', 'want_to_play']);
  });

  it('shows only the games on the chosen list', () => {
    const azul = makeGame(2, 'Azul');
    const entries = [entry(ROOT, 'owned'), entry(azul, 'wishlist')];
    expect(names(entries, stored(ROOT, azul), 'owned')).toEqual(['Root']);
    expect(names(entries, stored(ROOT, azul), 'wishlist')).toEqual(['Azul']);
  });

  it.each([
    ['both copies', stored(ROOT, RIVERFOLK)],
    ["only the base game's copy", stored(ROOT)],
    ["only the expansion's copy", stored(RIVERFOLK)],
  ])('counts an owned expansion under its owned base game, from %s', (_label, games) => {
    const entries = [entry(ROOT, 'owned'), entry(RIVERFOLK, 'owned')];
    expect(names(entries, games, 'owned')).toEqual(['Root +1']);
    expect(names(entries, games, 'all')).toEqual(['Root +1']);
  });

  it('counts an expansion under each of its owned base games', () => {
    const junior = makeGame(3, 'Root Junior');
    const shared = makeGame(13, 'Shared', { kind: 'expansion', baseGames: [{ bggId: 1, name: '' }, { bggId: 3, name: '' }] });
    const entries = [entry(ROOT, 'owned'), entry(junior, 'owned'), entry(shared, 'owned')];
    expect(names(entries, stored(ROOT, junior, shared), 'owned')).toEqual(['Root +1', 'Root Junior +1']);
  });

  it("gives an expansion its own row when its base game isn't owned", () => {
    const entries = [entry(ROOT, 'wishlist'), entry(RIVERFOLK, 'owned')];
    expect(names(entries, stored(ROOT, RIVERFOLK), 'owned')).toEqual(['Riverfolk']);
  });

  it("doesn't count an owned expansion under a base game that isn't owned", () => {
    const entries = [entry(ROOT, 'wishlist'), entry(RIVERFOLK, 'owned')];
    const games = stored(ROOT, RIVERFOLK);
    expect(names(entries, games, 'wishlist')).toEqual(['Root']);
    expect(names(entries, games, 'all')).toEqual(['Riverfolk', 'Root']);
    const root = buildRows(entries, games, 'wishlist')[0];
    expect([root.minPlayers, root.maxPlayers]).toEqual([2, 4]);
  });

  it('moves an expansion under its base game once the link is known', () => {
    const entries = [entry(ROOT, 'owned'), entry(RIVERFOLK, 'owned')];
    expect(names(entries, stored(), 'owned')).toEqual(['Riverfolk', 'Root']);
    expect(names(entries, stored(RIVERFOLK), 'owned')).toEqual(['Root +1']);
  });

  it('gives an expansion its own row on Wishlist and Want to Play', () => {
    const entries = [entry(ROOT, 'owned'), entry(UNDERWORLD, 'wishlist'), entry(RIVERFOLK, 'owned'), entry(RIVERFOLK, 'want_to_play')];
    const games = stored(ROOT, RIVERFOLK, UNDERWORLD);
    expect(names(entries, games, 'wishlist')).toEqual(['Underworld']);
    expect(names(entries, games, 'want_to_play')).toEqual(['Riverfolk']);
    expect(names(entries, games, 'owned')).toEqual(['Root +1']);
    expect(names(entries, games, 'all')).toEqual(['Riverfolk', 'Root +1', 'Underworld']);
  });

  it('keeps an expansion of an expansion visible', () => {
    const addOn = makeGame(14, 'Add-on', { kind: 'expansion', baseGames: [{ bggId: 11, name: 'Riverfolk' }] });
    const entries = [entry(ROOT, 'owned'), entry(RIVERFOLK, 'owned'), entry(addOn, 'owned')];
    expect(names(entries, stored(ROOT, RIVERFOLK, addOn), 'owned')).toEqual(['Add-on', 'Root +1']);
  });

  it("combines players with owned expansions, and keeps the base game's time and weight", () => {
    const entries = [entry(ROOT, 'owned'), entry(RIVERFOLK, 'owned'), entry(UNDERWORLD, 'owned')];
    const [row] = buildRows(entries, stored(ROOT, RIVERFOLK, UNDERWORLD), 'owned');
    expect(row).toMatchObject({ minPlayers: 1, maxPlayers: 6, minTime: 60, maxTime: 90, playingTime: 90, weight: 3.8 });
  });

  it('ignores missing player limits', () => {
    const blank = makeGame(11, 'Riverfolk', { kind: 'expansion', baseGames: [{ bggId: 1, name: 'Root' }] });
    const [row] = buildRows([entry(ROOT, 'owned'), entry(blank, 'owned')], stored(ROOT, blank), 'owned');
    expect(row).toMatchObject({ minPlayers: 2, maxPlayers: 4 });
  });

  it("uses the entry's name and kind for a game without a stored copy", () => {
    const [row] = buildRows([entry(RIVERFOLK, 'owned')], stored(), 'all');
    expect(row).toMatchObject({
      bggId: 11, name: 'Riverfolk', kind: 'expansion', thumbnailUrl: null, minPlayers: null, maxPlayers: null,
      minTime: null, maxTime: null, playingTime: null, weight: null, expansionCount: 0,
    });
  });
});

describe('sortRows', () => {
  const games = [
    makeGame(1, 'beta', { minPlayers: 2, maxPlayers: 4, playingTime: 30, weight: 2 }),
    makeGame(2, 'Alpha', { minPlayers: 2, maxPlayers: 5, maxTime: 20, weight: 3 }),
    makeGame(3, 'Gamma', { minPlayers: 1, maxPlayers: 8, minTime: 60 }),
    makeGame(4, 'Delta'),
  ];
  const rows = buildRows(games.map(g => entry(g, 'owned')), stored(...games), 'owned');
  const sorted = (key: Parameters<typeof sortRows>[1], descending = false) => sortRows(rows, key, descending).map(r => r.name);

  it('ignores case in names', () => {
    expect(sorted('name')).toEqual(['Alpha', 'beta', 'Delta', 'Gamma']);
    expect(sorted('name', true)).toEqual(['Gamma', 'Delta', 'beta', 'Alpha']);
  });

  it('puts games without a value last in both directions', () => {
    expect(sorted('players')).toEqual(['Gamma', 'beta', 'Alpha', 'Delta']);
    expect(sorted('players', true)).toEqual(['Alpha', 'beta', 'Gamma', 'Delta']);
    expect(sorted('minutes')).toEqual(['Alpha', 'beta', 'Gamma', 'Delta']);
    expect(sorted('weight', true)).toEqual(['Alpha', 'beta', 'Delta', 'Gamma']);
  });
});
