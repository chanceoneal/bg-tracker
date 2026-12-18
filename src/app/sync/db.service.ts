import { Injectable, effect, inject, signal } from '@angular/core';

import { AuthService } from '../services/auth.service';
import { AppDb } from './app-db';

@Injectable({ providedIn: 'root' })
export class DbService {
  private readonly auth = inject(AuthService);
  private readonly _db = signal<AppDb | null>(null);
  /** The logged-in user's database, or null when logged out. */
  readonly db = this._db.asReadonly();

  constructor() {
    effect(() => {
      const userId = this.auth.user()?.id ?? null;
      const open = this._db();
      if (open && userId !== null && open.name === `bg-tracker-${userId}`) return;
      open?.close();
      this._db.set(userId === null ? null : new AppDb(userId));
    });
  }

  current(): AppDb {
    const db = this._db();
    if (!db) throw new Error('No user database');
    return db;
  }

  async deleteCurrent(): Promise<void> {
    const db = this._db();
    if (!db) return;
    this._db.set(null);
    await db.delete();
  }
}
