import { Injectable, Signal, inject } from '@angular/core';

import { AuthService } from '../services/auth.service';
import { AppDb } from '../sync/app-db';
import { liveSignal } from '../sync/live-signal';
import { Change } from '../sync/sync-store';
import { ratingId } from './rating-id';

/** One rating per user and game; the latest replaces the earlier one. */
@Injectable({ providedIn: 'root' })
export class RatingsService {
  private readonly auth = inject(AuthService);

  /** The user's rating of a game; null when unrated, undefined while loading. Call in an injection context. */
  rating(bggId: number): Signal<number | null | undefined> {
    return liveSignal<number | null | undefined>(
      async db => (await db.ratings.where('bggId').equals(bggId).first())?.rating ?? null,
      undefined,
    );
  }

  /** The rating record's ID. Work it out before a Dexie transaction: hashing inside one would end it. */
  idFor(bggId: number): Promise<string> {
    return ratingId(this.auth.user()!.id, bggId);
  }

  /** The change that sets the rating to `value` (null clears it), or null when it is already that. */
  async change(db: AppDb, id: string, bggId: number, value: number | null): Promise<Change | null> {
    const current = await db.ratings.get(id);
    if ((current?.rating ?? null) === value) return null;
    if (value === null) return { op: 'remove', table: 'ratings', id };
    const now = new Date().toISOString();
    return { op: 'upsert', table: 'ratings', record: { id, bggId, rating: value, ratedAt: now, createdAt: current?.createdAt ?? now } };
  }
}
