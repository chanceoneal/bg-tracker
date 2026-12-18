import { Injectable, computed, inject, signal } from '@angular/core';

import { AuthService } from '../services/auth.service';
import { AppDb } from './app-db';

@Injectable({ providedIn: 'root' })
export class DbService {
  private readonly auth = inject(AuthService);
  // One-entry cache, so each user id has one open AppDb at a time.
  private cached: AppDb | null = null;
  private lastUserId: string | null = null;
  /** Set by deleteCurrent() so the deleted database isn't reopened until the user changes. */
  private deletedUserId: string | null = null;
  private readonly deletions = signal(0);

  /** The logged-in user's database, derived synchronously from the user; null when logged out. */
  readonly db = computed<AppDb | null>(() => {
    this.deletions();
    const userId = this.auth.user()?.id ?? null;
    if (userId !== this.lastUserId) {
      this.lastUserId = userId;
      this.deletedUserId = null;
    }
    if (userId === null || this.deletedUserId === userId) {
      this.discard();
      return null;
    }
    if (this.cached?.name !== `bg-tracker-${userId}`) {
      this.cached?.close();
      this.cached = new AppDb(userId);
    }
    return this.cached;
  });

  current(): AppDb {
    const db = this.db();
    if (!db) throw new Error('No user database');
    return db;
  }

  async deleteCurrent(): Promise<void> {
    const db = this.db();
    if (!db) return;
    this.deletedUserId = this.lastUserId;
    this.deletions.update(n => n + 1);
    await db.delete();
  }

  private discard(): void {
    this.cached?.close();
    this.cached = null;
  }
}
