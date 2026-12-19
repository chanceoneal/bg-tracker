import { InjectionToken, Injectable, Injector, inject } from '@angular/core';

import { DEVICE_FIELDS, OutboxEntry, SyncedTableName } from './app-db';
import { DbService } from './db.service';
import { liveSignal } from './live-signal';

/** Lets SyncStore ask for a sync without depending on SyncEngine (which depends on SyncStore). */
export const SYNC_SCHEDULER = new InjectionToken<{ schedule(delayMs: number): void }>('SYNC_SCHEDULER', {
  factory: () => ({ schedule: () => {} }),
});

const WRITE_SYNC_DELAY_MS = 2000;

/** Every feature saves user data through here: the local record and its outbox entry, atomically. */
@Injectable({ providedIn: 'root' })
export class SyncStore {
  private readonly dbs = inject(DbService);
  private readonly injector = inject(Injector);

  /** Number of changes waiting in the outbox. */
  readonly pending = liveSignal(db => db.outbox.count(), 0);

  async upsert<T extends { id: string }>(table: SyncedTableName, record: T): Promise<void> {
    const db = this.dbs.current();
    const stamped = { ...record, updatedAt: new Date().toISOString() };
    const wire: Record<string, unknown> = {};
    for (const field of DEVICE_FIELDS[table]) {
      // JSON drops undefined, and the server refuses a record with a field missing.
      wire[field] = (stamped as Record<string, unknown>)[field] ?? null;
    }
    const entry: OutboxEntry = {
      mutationId: crypto.randomUUID(),
      table,
      op: 'upsert',
      recordId: record.id,
      record: wire as OutboxEntry['record'],
      attempts: 0,
    };
    await db.transaction('rw', db.table(table), db.outbox, async () => {
      await db.table(table).put(stamped);
      await db.outbox.add(entry);
    });
    this.scheduleSync();
  }

  async remove(table: SyncedTableName, id: string): Promise<void> {
    const db = this.dbs.current();
    const entry: OutboxEntry = {
      mutationId: crypto.randomUUID(),
      table,
      op: 'delete',
      recordId: id,
      record: { id },
      attempts: 0,
    };
    await db.transaction('rw', db.table(table), db.outbox, async () => {
      await db.table(table).delete(id);
      await db.outbox.add(entry);
    });
    this.scheduleSync();
  }

  pendingCount(): Promise<number> {
    return this.dbs.current().outbox.count();
  }

  /** Looks the scheduler up on use: it is SyncEngine, which injects this class. */
  private scheduleSync(): void {
    this.injector.get(SYNC_SCHEDULER).schedule(WRITE_SYNC_DELAY_MS);
  }
}
