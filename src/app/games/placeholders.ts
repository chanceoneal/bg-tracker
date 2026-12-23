import { Injectable, Signal, inject } from '@angular/core';

import { movePlays } from '../plays/placeholder-plays';
import { ScoresheetsService, moveSheet } from '../plays/scoresheets.service';
import { DbService } from '../sync/db.service';
import { liveSignal } from '../sync/live-signal';
import { SyncStore } from '../sync/sync-store';
import { PlaceholderGame } from './game.types';

/** Games the user made up or couldn't find on BoardGameGeek. Every write goes through the sync store. */
@Injectable({ providedIn: 'root' })
export class Placeholders {
  private readonly dbs = inject(DbService);
  private readonly store = inject(SyncStore);
  private readonly sheets = inject(ScoresheetsService);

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

  /** Its scoresheet goes with it. Plays keep their own copies. */
  async remove(id: string): Promise<void> {
    const db = this.dbs.current();
    await db.transaction('rw', [db.placeholder_games, db.scoresheets, db.outbox], async () => {
      const sheets = await db.scoresheets.where('placeholderId').equals(id).toArray();
      if (this.dbs.db() !== db) throw new Error('The user changed while saving');
      await this.store.apply([
        { op: 'remove', table: 'placeholder_games', id },
        ...sheets.map(sheet => ({ op: 'remove' as const, table: 'scoresheets' as const, id: sheet.id })),
      ]);
    });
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
    const sheetId = fields.matchedBggId ? await this.sheets.idFor({ bggId: fields.matchedBggId, placeholderId: null }) : null;
    // Matching moves the placeholder's plays and scoresheet to the game in the same transaction.
    await db.transaction('rw', [db.placeholder_games, db.plays, db.scoresheets, db.games, db.outbox], async () => {
      const current = await db.placeholder_games.get(id);
      if (!current) throw new Error(`Placeholder ${id} not found`);
      const next = { ...current, ...fields };
      const moves = next.matchedBggId && next.matchedBggId !== current.matchedBggId 
        ? [...(await movePlays(db, id, next.matchedBggId)), ...(await moveSheet(db, id, next.matchedBggId, sheetId!))]
        : [];
      // apply reads the current database synchronously when called, so this check leaves no gap.
      if (this.dbs.db() !== db) throw new Error('The user changed while saving');
      await this.store.apply([{ op: 'upsert', table: 'placeholder_games', record: next }, ...moves]);
    });
  }
}
