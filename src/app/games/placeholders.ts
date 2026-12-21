import { Injectable, Signal, inject } from '@angular/core';

import { movePlays } from '../plays/placeholder-plays';
import { DbService } from '../sync/db.service';
import { liveSignal } from '../sync/live-signal';
import { SyncStore } from '../sync/sync-store';
import { PlaceholderGame } from './game.types';

/** Games the user made up or couldn't find on BoardGameGeek. Every write goes through the sync store. */
@Injectable({ providedIn: 'root' })
export class Placeholders {
  private readonly dbs = inject(DbService);
  private readonly store = inject(SyncStore);

  async create(name: string): Promise<string> {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    await this.store.upsert('placeholder_games', { id, name, matchedBggId: null, createdAt: now, updatedAt: now });
    return id;
  }

  rename(id: string, name: string): Promise<void> {
    return this.change(id, { name });
  }

  match(id: string, bggId: number): Promise<void> {
    return this.change(id, { matchedBggId: bggId });
  }

  remove(id: string): Promise<void> {
    return this.store.remove('placeholder_games', id);
  }

  /** `undefined` while loading, `null` when there is no such placeholder. Call in an injection context. */
  get(id: string): Signal<PlaceholderGame | null | undefined> {
    return liveSignal<PlaceholderGame | null | undefined>(
      async db => (await db.placeholder_games.get(id)) ?? null,
      undefined,
    );
  }

  /** Starts from the local record, so a rename never drops the match and the other way round. */
  private async change(id: string, fields: Partial<PlaceholderGame>): Promise<void> {
    const db = this.dbs.current();
    // Matching moves the placeholder's plays to the game in the same transaction.
    await db.transaction('rw', [db.placeholder_games, db.plays, db.games, db.outbox], async () => {
      const current = await db.placeholder_games.get(id);
      if (!current) throw new Error(`Placeholder ${id} not found`);
      const next = { ...current, ...fields };
      const moves = next.matchedBggId && next.matchedBggId !== current.matchedBggId ? await movePlays(db, id, next.matchedBggId) : [];
      // apply reads the current database synchronously when called, so this check leaves no gap.
      if (this.dbs.db() !== db) throw new Error('The user changed while saving');
      await this.store.apply([{ op: 'upsert', table: 'placeholder_games', record: next }, ...moves]);
    });
  }
}
