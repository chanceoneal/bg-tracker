import { Injectable, computed, inject } from '@angular/core';

import { uuidV5 } from '../collection/entry-id';
import { AuthService } from '../services/auth.service';
import { AppDb } from '../sync/app-db';
import { DbService } from '../sync/db.service';
import { liveSignal } from '../sync/live-signal';
import { Change, SyncStore } from '../sync/sync-store';
import { withScoring } from './play-result';
import { Scoresheet } from './play.types';
import { SheetContent, changeRows, cleanRow, hasRounds, withSheet } from './scoresheet';

/** Never change this: the same game's sheet saved again would become a second record. */
const NAMESPACE = '5c9a3d0e-7b14-4e0b-a2f6-1f8d6b7e9a35';

export type SheetGame = { bggId: number | null; placeholderId: string | null };

/** The same on every device, so a user has one sheet per game. */
export function scoresheetId(userId: string, game: SheetGame): Promise<string> {
  return uuidV5(NAMESPACE, `${userId}:${game.bggId !== null ? game.bggId : `p:${game.placeholderId}`}`);
}

const isFor = (sheet: SheetGame, game: SheetGame) =>
  game.bggId !== null ? sheet.bggId === game.bggId : sheet.placeholderId === game.placeholderId;

/** The user's scoresheets, one per game. Plays keep their own copy, so changes here don't reach saved ones. */
@Injectable({ providedIn: 'root' })
export class ScoresheetsService {
  private readonly auth = inject(AuthService);
  private readonly dbs = inject(DbService);
  private readonly store = inject(SyncStore);

  /** `undefined` while loading. */
  readonly all = liveSignal<Scoresheet[] | undefined>(db => db.scoresheets.toArray(), undefined);
  readonly loaded = computed(() => this.all() !== undefined);

  /** The user's sheet for a game; null when there is none, or none known yet. */
  find(game: SheetGame): Scoresheet | null {
    return this.all()?.find(sheet => isFor(sheet, game)) ?? null;
  }

  /** The record's ID. Work it out before a Dexie transaction: hashing inside one would end it. */
  idFor(game: SheetGame): Promise<string> {
    return scoresheetId(this.auth.user()!.id, game);
  }

  /**
   * Saves the game's sheet, and puts its rows on the play it was opened from, if that has a copy. A
   * running play without scores is also won the way the sheet says from now on.
   */
  async save(game: SheetGame, content: SheetContent, playId: string | null = null): Promise<void> {
    const db = this.dbs.current();
    const id = await this.idFor(game);
    const rows = content.rows.map(cleanRow);
    await db.transaction('rw', [db.scoresheets, db.plays, db.outbox], async () => {
      const { bggId, placeholderId } = game;
      const before = await db.scoresheets.get(id);
      const createdAt = before?.createdAt ?? new Date().toISOString();
      const rounds = content.rounds ?? 1;
      const changes: Change[] = [{ op: 'upsert', table: 'scoresheets', record: { id, bggId, placeholderId, scoring: content.scoring, rows, rounds, createdAt } }];
      const play = playId ? await db.plays.get(playId) : undefined;
      if (play) {
        const unscored = play.status === 'in_progress' && play.players.every(p => p.score === null);
        const scored = unscored ? withScoring(play, content.scoring) : play;
        // Rounds added or removed during the play stay, unless the sheet's own number was changed.
        const newRounds = scored.sheet && (rounds !== (before?.rounds ?? 1) || !hasRounds(scored.sheet)) ? rounds : undefined;
        const record = scored.sheet ? withSheet(scored, scored.sheet, changeRows(scored.sheet, rows, newRounds).sheet) : scored;
        if (record !== play) changes.push({ op: 'upsert', table: 'plays', record });
      }
      if (this.dbs.db() !== db) throw new Error('The user changed while saving');
      await this.store.apply(changes);
    });
  }

  remove(sheet: Scoresheet): Promise<void> {
    return this.store.remove('scoresheets', sheet.id);
  }
}

/** The changes that move a placeholder's sheet to the game it was matched to. The game's own sheet wins. */
export async function moveSheet(db: AppDb, placeholderId: string, bggId: number, newId: string): Promise<Change[]> {
  const sheets = await db.scoresheets.where('placeholderId').equals(placeholderId).toArray();
  const taken = (await db.scoresheets.get(newId)) !== undefined;
  return sheets.flatMap((sheet, i): Change[] => [
    ...(taken || i > 0 ? [] : [{ op: 'upsert' as const, table: 'scoresheets' as const, record: { ...sheet, id: newId, bggId, placeholderId: null } }]),
    { op: 'remove', table: 'scoresheets', id: sheet.id },
  ]);
}
