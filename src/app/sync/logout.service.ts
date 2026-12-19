import { Injectable, inject } from '@angular/core';

import { AuthService } from '../services/auth.service';
import { DbService } from './db.service';
import { SyncEngine } from './sync-engine';

/** Logs out after warning about changes that never reached the server, and wipes the device database. */
@Injectable({ providedIn: 'root' })
export class LogoutService {
  private readonly auth = inject(AuthService);
  private readonly dbs = inject(DbService);
  private readonly engine = inject(SyncEngine);

  /** Resolves false when the user cancels at the warning; nothing is changed then. */
  async logout(): Promise<boolean> {
    const pending = (await this.dbs.db()?.outbox.count()) ?? 0;
    if (pending > 0) {
      const changes = pending === 1 ? '1 change hasn\'t' : `${pending} changes haven't`;
      if (!confirm(`${changes} synced and will be lost.`)) return false;
    }
    // Stop first so a run in flight can't write into the database that is about to go.
    this.engine.stop();
    await this.dbs.deleteCurrent();
    this.auth.logout();
    return true;
  }
}
