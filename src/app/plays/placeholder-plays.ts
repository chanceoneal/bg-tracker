import { Injectable, Injector, effect, inject, untracked } from '@angular/core';

import { AppDb } from '../sync/app-db';
import { DbService } from '../sync/db.service';
import { liveSignal } from '../sync/live-signal';
import { Change, SyncStore } from '../sync/sync-store';
import { Play } from './play.types';
import { ScoresheetsService, moveSheet } from './scoresheets.service';

/** The changes that move a placeholder's plays to the BoardGameGeek game it was matched to. */
export async function movePlays(db: AppDb, placeholderId: string, bggId: number): Promise<Change[]> {
  const plays = await db.plays.where('placeholderId').equals(placeholderId).toArray();
  const name = (await db.games.get(bggId))?.name;
  return plays.map(play => ({
    op: 'upsert',
    table: 'plays',
    record: { ...play, bggId, placeholderId: null, gameName: name ?? play.gameName } satisfies Play,
  }));
}

/**
 * Moves plays and scoresheets of placeholders already matched to a game, including those that arrive from another
 * device after the match. Matching on this device moves them itself (`Placeholders`).
 */
@Injectable({ providedIn: 'root' })
export class PlaceholderPlays {
  private readonly dbs = inject(DbService);
  private readonly store = inject(SyncStore);
  private readonly injector = inject(Injector);
  private readonly sheets = inject(ScoresheetsService);
  private running = false;
  private started = false;

  /** Plays and scoresheets pointing at a matched placeholder, with the game it was matched to. */
  private readonly stranded = liveSignal<{ placeholderId: string; bggId: number }[]>(async db => {
    const [plays, sheets] = [await db.plays.where('placeholderId').above('').toArray(), await db.scoresheets.where('placeholderId').above('').toArray()];
    const ids = new Set([...plays, ...sheets].map(p => p.placeholderId!));
    const placeholders = await db.placeholder_games.bulkGet([...ids]);
    return placeholders.flatMap(p => (p?.matchedBggId ? [{ placeholderId: p.id, bggId: p.matchedBggId }] : []));
  }, []);

  /** Call once at app start. */
  start(): void {
    if (this.started) return;
    this.started = true;
    effect(
      () => {
        const stranded = this.stranded();
        const db = this.dbs.db();
        if (!db || stranded.length === 0 || this.running) return;
        untracked(() => void this.move(db, stranded));
      },
      { injector: this.injector },
    );
  }

  private async move(db: AppDb, stranded: { placeholderId: string; bggId: number }[]): Promise<void> {
    this.running = true;
    try {
      const moves = await Promise.all(
        stranded.map(async s => ({ ...s, sheetId: await this.sheets.idFor({ bggId: s.bggId, placeholderId: null }) })),
      );
      await db.transaction('rw', [db.plays, db.scoresheets, db.games, db.outbox], async () => {
        const changes: Change[] = [];
        const taken = new Set<string>();
        for (const { placeholderId, bggId, sheetId } of moves) {
          changes.push(...(await movePlays(db, placeholderId, bggId)));
          // Two placeholders matched to one game: the first one's sheet is kept.
          const moved = await moveSheet(db, placeholderId, bggId, sheetId);
          changes.push(...moved.filter(c => c.op === 'remove' || !taken.has(sheetId)));
          if (moved.length > 0) taken.add(sheetId);
        }
        if (changes.length && this.dbs.db() === db) await this.store.apply(changes);
      });
    } catch (err) {
      console.error('Moving plays of a matched placeholder failed', err);
    } finally {
      this.running = false;
    }
  }
}
