import { CollectionEntry, GameIdentity, ListName } from '../collection.types';
import { ImportRow, Preview, planImport } from './import-plan';

const game = (bggId: number, name: string): GameIdentity => ({ bggId, name, kind: 'base' });
const ROOT = game(1, 'Root');
const AZUL = game(2, 'azul');
const BRASS = game(3, 'Brass');

const preview = (games: [GameIdentity, ...ListName[]][], removed: [GameIdentity, ListName][] = []): Preview => ({
  games: games.map(([g, ...lists]) => ({ ...g, lists })),
  removed: removed.map(([g, list]) => ({ bggId: g.bggId, list })),
});
const entry = (g: GameIdentity, list: ListName): CollectionEntry => ({ ...g, id: `${g.bggId}-${list}`, list, updatedAt: '' });
const show = (rows: ImportRow[]) => rows.map(row => `${row.game.name}: ${row.lists.join(', ')}`);

describe('planImport', () => {
  it('sorts games into new, removed before and already there, by name', () => {
    const plan = planImport(
      preview([[ROOT, 'owned'], [BRASS, 'owned'], [AZUL, 'want_to_play'], [game(4, 'Catan'), 'owned']], [[game(4, 'Catan'), 'owned']]),
      [entry(BRASS, 'owned')],
      [],
    );
    expect(show(plan.fresh)).toEqual(['azul: want_to_play', 'Root: owned']);
    expect(show(plan.removedBefore)).toEqual(['Catan: owned']);
    expect(plan.already).toBe(1);
  });

  it('splits a game that was removed from only one of its lists', () => {
    const plan = planImport(preview([[ROOT, 'owned', 'want_to_play']], [[ROOT, 'want_to_play']]), [], []);
    expect(show(plan.fresh)).toEqual(['Root: owned']);
    expect(show(plan.removedBefore)).toEqual(['Root: want_to_play']);
    expect(plan.already).toBe(0);
  });

  it('counts removals still waiting to sync as removed before', () => {
    const plan = planImport(preview([[ROOT, 'owned']]), [], [{ bggId: 1, list: 'owned' }]);
    expect(plan.fresh).toEqual([]);
    expect(show(plan.removedBefore)).toEqual(['Root: owned']);
  });

  it('never calls an entry removed while it is on the list', () => {
    const plan = planImport(preview([[ROOT, 'owned']], [[ROOT, 'owned']]), [entry(ROOT, 'owned')], []);
    expect(plan).toEqual({ fresh: [], removedBefore: [], already: 1 });
  });

  it("doesn't offer Wishlist for a game that is owned", () => {
    const plan = planImport(preview([[ROOT, 'wishlist'], [AZUL, 'wishlist', 'want_to_play']]), [entry(ROOT, 'owned'), entry(AZUL, 'owned')], []);
    expect(show(plan.fresh)).toEqual(['azul: want_to_play']);
    expect(plan.already).toBe(1);
  });
});
