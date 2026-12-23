import { InjectionToken, Injectable, Injector, inject } from '@angular/core';

import { DEVICE_FIELDS, LATER_FIELDS, OutboxEntry, SyncedTableName } from './app-db';
import { DbService } from './db.service';
import { liveSignal } from './live-signal';

/** Lets SyncStore ask for a sync without depending on SyncEngine (which depends on SyncStore). */
export const SYNC_SCHEDULER = new InjectionToken<{ schedule(delayMs: number): void }>('SYNC_SCHEDULER', {
  factory: () => ({ schedule: () => {} }),
});

export type Change =
  | { op: 'upsert'; table: SyncedTableName; record: { id: string } & Record<string, unknown> }
  | { op: 'remove'; table: SyncedTableName; id: string };

const WRITE_SYNC_DELAY_MS = 2000;

/** Every feature saves user data through here: the local record and its outbox entry, atomically. */
@Injectable({ providedIn: 'root' })
export class SyncStore {
  private readonly dbs = inject(DbService);
  private readonly injector = inject(Injector);

  /** Number of changes waiting in the outbox. */
  readonly pending = liveSignal(db => db.outbox.count(), 0);

  upsert<T extends { id: string }>(table: SyncedTableName, record: T): Promise<void> {
    return this.apply([{ op: 'upsert', table, record }]);
  }

  remove(table: SyncedTableName, id: string): Promise<void> {
    return this.apply([{ op: 'remove', table, id }]);
  }

  /** Saves several changes in order: all of them, or none. */
  async apply(changes: Change[]): Promise<void> {
    if (changes.length === 0) return;
    const db = this.dbs.current();
    const updatedAt = new Date().toISOString();
    const tables = [...new Set(changes.map(change => change.table))].map(name => db.table(name));
    await db.transaction('rw', [...tables, db.outbox], async () => {
      for (const change of changes) {
        if (change.op === 'upsert') await db.table(change.table).put({ ...change.record, updatedAt });
        else await db.table(change.table).delete(change.id);
      }
      await db.outbox.bulkAdd(changes.map(toOutbox));
    });
    this.scheduleSync();
  }

  /** IDs of the records of `table` whose removal hasn't reached the server yet. */
  async pendingDeletes(table: SyncedTableName): Promise<Set<string>> {
    const outbox = await this.dbs.current().outbox.toArray();
    return new Set(outbox.filter(entry => entry.table === table && entry.op === 'delete').map(entry => entry.recordId));
  }

  pendingCount(): Promise<number> {
    return this.dbs.current().outbox.count();
  }

  /** Looks the scheduler up on use: it is SyncEngine, which injects this class. */
  private scheduleSync(): void {
    this.injector.get(SYNC_SCHEDULER).schedule(WRITE_SYNC_DELAY_MS);
  }
}

function toOutbox(change: Change): OutboxEntry {
  const recordId = change.op === 'upsert' ? change.record.id : change.id;
  const record: OutboxEntry['record'] = { id: recordId };
  if (change.op === 'upsert') {
    // JSON drops undefined, and the server refuses a record with a field missing.
    for (const field of DEVICE_FIELDS[change.table]) {
      if (change.record[field] === undefined && LATER_FIELDS.has(field)) continue;
      record[field] = change.record[field] ?? null;
    }
  }
  return {
    mutationId: crypto.randomUUID(),
    table: change.table,
    op: change.op === 'upsert' ? 'upsert' : 'delete',
    recordId,
    record,
    attempts: 0,
  };
}
