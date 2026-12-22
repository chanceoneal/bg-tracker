import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom, timeout } from 'rxjs';

import { DbService } from '../sync/db.service';
import { SyncEngine } from '../sync/sync-engine';
import { PlayMarksService } from './play-marks.service';

const ANSWER_MS = 30_000;

/** Settles a play that was logged twice. */
@Injectable({ providedIn: 'root' })
export class DuplicatesService {
  private readonly http = inject(HttpClient);
  private readonly dbs = inject(DbService);
  private readonly engine = inject(SyncEngine);
  private readonly marks = inject(PlayMarksService);

  /**
   * Deletes the user's own copy, `mineId`, for everyone. The server does it, and only while the
   * other copy exists, so two people choosing each other's copy at once can't lose both.
   */
  async replaceMine(mineId: string, theirsId: string): Promise<void> {
    const db = this.dbs.current();
    await this.engine.runNow();
    // A change still waiting here would bring the play back when it is sent.
    if (await db.outbox.where('[table+recordId]').equals(['plays', mineId]).count()) {
      throw new Error('Your copy hasn’t synced yet. Try again when you’re online.');
    }
    await firstValueFrom(this.http.post(`/api/plays/${mineId}/replace-with/${theirsId}`, {}).pipe(timeout(ANSWER_MS)));
    if (this.dbs.db() !== db) return;
    await db.transaction('rw', [db.plays, db.play_photos, db.photoBlobs, db.photoUploads, db.outbox], async () => {
      const photoIds = (await db.play_photos.where('playId').equals(mineId).toArray()).map(p => p.id);
      await db.photoBlobs.bulkDelete(photoIds);
      await db.photoUploads.bulkDelete(photoIds);
      await db.play_photos.bulkDelete(photoIds);
      await db.outbox.filter(e => e.table === 'play_photos' && photoIds.includes(e.recordId)).delete();
      await db.plays.delete(mineId);
    });
    await this.engine.runNow().catch(() => {});
  }

  /** Leaves someone else's copy out of the user's history. */
  hide(playId: string): Promise<void> {
    return this.marks.hide(playId);
  }

  keepBoth(a: string, b: string): Promise<void> {
    return this.marks.keepBoth(a, b);
  }
}
