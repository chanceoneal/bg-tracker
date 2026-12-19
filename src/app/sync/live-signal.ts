import { DestroyRef, Signal, effect, inject, signal, untracked } from '@angular/core';
import { liveQuery } from 'dexie';

import { AppDb } from './app-db';
import { DbService } from './db.service';

/**
 * Exposes a Dexie live query as a signal. Re-subscribes when the user's database
 * changes and falls back to `initial` while logged out, or while `enabled` is false (the query
 * doesn't run then). Call in an injection context.
 */
export function liveSignal<T>(
  query: (db: AppDb) => T | Promise<T>,
  initial: T,
  enabled?: Signal<boolean>,
): Signal<T> {
  const dbs = inject(DbService);
  const value = signal(initial);
  let unsubscribe: (() => void) | null = null;
  const stop = () => {
    unsubscribe?.();
    unsubscribe = null;
  };

  effect(() => {
    const db = enabled && !enabled() ? null : dbs.db();
    stop();
    untracked(() => value.set(initial));
    if (!db) return;
    const sub = liveQuery(() => query(db)).subscribe({
      next: v => value.set(v),
      error: err => console.error('liveSignal query failed', err),
    });
    unsubscribe = () => sub.unsubscribe();
  });
  inject(DestroyRef).onDestroy(stop);
  return value.asReadonly();
}
