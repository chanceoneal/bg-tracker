import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import Dexie from 'dexie';

import { DbService } from '../sync/db.service';
import { SyncStore } from '../sync/sync-store';
import { CollectionService } from './collection.service';
import { GameIdentity } from './collection.types';
import { loginAs, makeGame } from './testing';

@Component({ template: '' })
class Blank {}

const ROOT: GameIdentity = { bggId: 237182, name: 'Root', kind: 'base' };
const AZUL: GameIdentity = { bggId: 230802, name: 'Azul', kind: 'base' };

describe('CollectionService', () => {
  let service: CollectionService;
  let dbs: DbService;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([{ path: 'games', component: Blank }, { path: 'play', component: Blank }])],
    });
    dbs = TestBed.inject(DbService);
    loginAs('A');
    service = TestBed.inject(CollectionService);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    dbs.db()?.close();
    await Dexie.delete('bg-tracker-A');
    await Dexie.delete('bg-tracker-B');
  });

  const stored = async () =>
    (await dbs.current().collection_entries.toArray()).map(e => `${e.name}: ${e.list}`).sort();
  const pending = () => dbs.current().outbox.count();

  it('saves a game on a list with its name and kind', async () => {
    const change = await service.set(ROOT, 'owned', true);
    expect(await dbs.current().collection_entries.toArray()).toEqual([
      expect.objectContaining({ ...ROOT, list: 'owned' }),
    ]);
    expect(change.added.map(e => e.list)).toEqual(['owned']);
    expect(change.removed).toEqual([]);
  });

  it('adding to Owned takes the game off Wishlist, and leaves Want to Play', async () => {
    await service.set(ROOT, 'wishlist', true);
    await service.set(ROOT, 'want_to_play', true);
    const change = await service.set(ROOT, 'owned', true);
    expect(await stored()).toEqual(['Root: owned', 'Root: want_to_play']);
    expect(change.added.map(e => e.list)).toEqual(['owned']);
    expect(change.removed.map(e => e.list)).toEqual(['wishlist']);
  });

  it('removing from Owned leaves Wishlist alone', async () => {
    await service.set(ROOT, 'owned', true);
    await service.set(ROOT, 'wishlist', true);
    expect(await stored()).toEqual(['Root: owned', 'Root: wishlist']);
    await service.set(ROOT, 'owned', false);
    expect(await stored()).toEqual(['Root: wishlist']);
  });

  it('writes nothing when the list is already as asked', async () => {
    await service.set(ROOT, 'owned', true);
    const before = await pending();
    expect(await service.set(ROOT, 'owned', true)).toEqual({ added: [], removed: [] });
    expect(await service.set(ROOT, 'wishlist', false)).toEqual({ added: [], removed: [] });
    expect(await pending()).toBe(before);
  });

  it('undo restores exactly what the change altered', async () => {
    await service.set(ROOT, 'wishlist', true);
    await service.undo(await service.set(ROOT, 'owned', true));
    expect(await stored()).toEqual(['Root: wishlist']);
    await service.undo(await service.set(ROOT, 'wishlist', false));
    expect(await stored()).toEqual(['Root: wishlist']);
  });

  it('addAll makes one record per game and list', async () => {
    const items = [
      { game: ROOT, list: 'owned' as const },
      { game: ROOT, list: 'owned' as const },
      { game: AZUL, list: 'want_to_play' as const },
    ];
    await service.addAll(items);
    const before = await pending();
    expect(before).toBe(2);
    await service.addAll(items);
    expect(await stored()).toEqual(['Azul: want_to_play', 'Root: owned']);
    expect(await pending()).toBe(before);
  });

  it('addAll keeps owned games off Wishlist', async () => {
    await service.set(AZUL, 'owned', true);
    await service.set(ROOT, 'wishlist', true);
    await service.addAll([
      { game: AZUL, list: 'wishlist' },
      { game: ROOT, list: 'owned' },
      { game: ROOT, list: 'wishlist' },
    ]);
    expect(await stored()).toEqual(['Azul: owned', 'Root: owned']);
  });

  it('saves nothing when the user changes meanwhile', async () => {
    const apply = vi.spyOn(TestBed.inject(SyncStore), 'apply');
    const saving = service.set(ROOT, 'owned', true);
    loginAs('B');
    await expect(saving).rejects.toThrow();
    expect(apply).not.toHaveBeenCalled();
    expect(await stored()).toEqual([]);
  });

  it('exposes the lists of each game', async () => {
    expect(service.entries()).toBeUndefined();
    await service.set(ROOT, 'owned', true);
    await service.set(ROOT, 'want_to_play', true);
    await vi.waitFor(() => {
      TestBed.tick();
      expect([...(service.listsByGame().get(ROOT.bggId) ?? [])].sort()).toEqual(['owned', 'want_to_play']);
    });
  });

  it('exposes the stored copies of listed games only', async () => {
    await dbs.current().games.bulkAdd([makeGame(ROOT.bggId, 'Root'), makeGame(9, 'Other')]);
    await service.set(ROOT, 'owned', true);
    await service.set(AZUL, 'owned', true);
    await vi.waitFor(() => {
      TestBed.tick();
      expect([...(service.games() ?? new Map()).keys()]).toEqual([ROOT.bggId]);
    });
  });
});
