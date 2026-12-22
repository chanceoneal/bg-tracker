import { Injectable, inject, signal } from '@angular/core';

import { AuthService } from '../services/auth.service';
import { DbService } from './db.service';
import { SyncEngine } from './sync-engine';

const DATABASE_MS = 5000;

/** Logs out after warning about changes that never reached the server, and wipes the device database. */
@Injectable({ providedIn: 'root' })
export class LogoutService {
  private readonly auth = inject(AuthService);
  private readonly dbs = inject(DbService);
  private readonly engine = inject(SyncEngine);

  private readonly _deletionFailed = signal(false);
  /** The last logout couldn't delete the device database; the login page says so. */
  readonly deletionFailed = this._deletionFailed.asReadonly();

  /**
   * Resolves false when the user cancels at the warning; nothing is changed then. Otherwise the user
   * ends up logged out, whatever the database does.
   */
  async logout(): Promise<boolean> {
    const warning = await this.warning();
    if (warning !== null && !confirm(warning)) return false;
    // Stop first so a run in flight can't write into the database that is about to go.
    this.engine.stop();
    this._deletionFailed.set(false);
    try {
      await answered(this.dbs.deleteCurrent());
    } catch (err) {
      console.error('Deleting the device database failed', err);
      this._deletionFailed.set(true);
    }
    this.auth.logout();
    return true;
  }

  /** What would be lost by logging out, or null for nothing. */
  private async warning(): Promise<string | null> {
    let pending: number;
    try {
      const db = this.dbs.db();
      // A photo the server hasn't received is lost with the database too.
      pending = (await answered(db ? Promise.all([db.outbox.count(), db.photoUploads.count()]).then(([a, b]) => a + b) : undefined)) ?? 0;
    } catch {
      return "Changes that haven't synced may be lost.";
    }
    if (pending === 0) return null;
    const changes = pending === 1 ? "1 change hasn't" : `${pending} changes haven't`;
    return `${changes} synced and will be lost.`;
  }
}

/** Rejects when the database hasn't answered after a while; a broken one may never do. */
async function answered<T>(work: PromiseLike<T> | undefined): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout>;
  const tooLong = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('The database did not answer')), DATABASE_MS);
  });
  try {
    return await Promise.race([work, tooLong]);
  } finally {
    clearTimeout(timer!);
  }
}
