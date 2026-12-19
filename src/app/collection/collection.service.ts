import { Injectable, computed, inject } from '@angular/core';

import { AuthService } from '../services/auth.service';
import { AppDb, CachedGame } from '../sync/app-db';
import { DbService } from '../sync/db.service';
import { liveSignal } from '../sync/live-signal';
import { Change, SyncStore } from '../sync/sync-store';
import { CollectionEntry, GameIdentity, ListName } from './collection.types';
import { entryId } from './entry-id';

export type ListItem = { game: GameIdentity; list: ListName };
/** What a change did to the lists, which `undo` reverses. */
export type ListChange = { added: CollectionEntry[]; removed: CollectionEntry[] };

/** The user's Owned, Wishlist and Want to Play lists. Adding a game to Owned takes it off Wishlist. */
@Injectable({ providedIn: 'root' })
export class CollectionService {
  private readonly auth = inject(AuthService);
  private readonly dbs = inject(DbService);
  private readonly store = inject(SyncStore);

  /** `undefined` while loading. */
  readonly entries = liveSignal<CollectionEntry[] | undefined>(db => db.collection_entries.toArray(), undefined);
  /** The stored copies of games on any list. `undefined` while loading. */
  readonly games = liveSignal<ReadonlyMap<number, CachedGame> | undefined>(async db => {
    const bggIds = new Set((await db.collection_entries.toArray()).map(entry => entry.bggId));
    const games = await db.games.bulkGet([...bggIds]);
    return new Map(games.flatMap(game => (game ? [[game.bggId, game] as const] : [])));
  }, undefined);
  readonly listsByGame = computed<ReadonlyMap<number, ReadonlySet<ListName>>>(() => {
    const lists = new Map<number, Set<ListName>>();
    for (const { bggId, list } of this.entries() ?? []) {
      if (!lists.has(bggId)) lists.set(bggId, new Set());
      lists.get(bggId)!.add(list);
    }
    return lists;
  });

  async set(game: GameIdentity, list: ListName, on: boolean): Promise<ListChange> {
    if (on) return this.add([{ game, list }]);
    const db = this.dbs.current();
    const removed = await db.collection_entries.where({ bggId: game.bggId, list }).toArray();
    return this.save(db, { added: [], removed });
  }

  async undo(change: ListChange): Promise<void> {
    await this.save(this.dbs.current(), { added: change.removed, removed: change.added });
  }

  /** Adds what isn't there yet, all or nothing. Owned games are left off Wishlist. */
  async addAll(items: ListItem[]): Promise<void> {
    const owned = new Set(items.filter(item => item.list === 'owned').map(item => item.game.bggId));
    for (const entry of await this.dbs.current().collection_entries.where({ list: 'owned' }).toArray()) owned.add(entry.bggId);
    await this.add(items.filter(item => item.list !== 'wishlist' || !owned.has(item.game.bggId)));
  }

  private async add(items: ListItem[]): Promise<ListChange> {
    const db = this.dbs.current();
    const userId = this.auth.user()!.id;
    const now = new Date().toISOString();
    const current = new Map((await db.collection_entries.toArray()).map(entry => [entry.id, entry]));
    const added = new Map<string, CollectionEntry>();
    for (const { game, list } of items) {
      const id = await entryId(userId, game.bggId, list);
      if (current.has(id)) continue;
      const { bggId, name, kind } = game;
      added.set(id, { id, bggId, name, kind, list, createdAt: now, updatedAt: now });
    }
    const bought = new Set([...added.values()].filter(entry => entry.list === 'owned').map(entry => entry.bggId));
    const removed = [...current.values()].filter(entry => entry.list === 'wishlist' && bought.has(entry.bggId));
    return this.save(db, { added: [...added.values()], removed });
  }

  private async save(db: AppDb, change: ListChange): Promise<ListChange> {
    // apply reads the current database synchronously when called, so this check leaves no gap.
    if (this.dbs.db() !== db) throw new Error('The user changed while saving');
    const table = 'collection_entries';
    await this.store.apply([
      ...change.added.map((record): Change => ({ op: 'upsert', table, record })),
      ...change.removed.map((entry): Change => ({ op: 'remove', table, id: entry.id })),
    ]);
    return change;
  }
}
