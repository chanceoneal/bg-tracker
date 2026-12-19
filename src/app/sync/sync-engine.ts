import { Injectable, Injector, Signal, computed, effect, inject, signal, untracked } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';

import { AuthService } from '../services/auth.service';
import { AppDb, DEVICE_FIELDS, OutboxEntry, SyncedTableName } from './app-db';
import { DbService } from './db.service';
import { liveSignal } from './live-signal';
import { NetworkService } from './network.service';
import { SyncStore } from './sync-store';

export type SyncState = 'synced' | 'syncing' | 'pending' | 'offline' | 'needs-login' | 'error';

type PushResult = { mutationId: string; status: 'ok' } | { mutationId: string; status: 'rejected'; reason: string };
type PushResponse = { results: PushResult[] };
type SyncRecord = { id: string; deleted: boolean; createdAt: string; updatedAt: string } & Record<string, unknown>;
type PullResponse = { changes: Record<string, SyncRecord[]>; cursor: number; hasMore: boolean };

const LOCK_NAME = 'bg-tracker-sync';
const PUSH_BATCH = 100;
const BACKOFF_MS = [5000, 15000, 60000, 300000];
const SYNCED_TABLES = Object.keys(DEVICE_FIELDS) as SyncedTableName[];

/** The run stopped because the API answered 401; the user has to log in again. */
class SessionExpired extends Error {}

/** The run belongs to a login that has since ended (stop() was called); it quietly gives up. */
class RunAbandoned extends Error {}

const PERIODIC_MS = 300_000;

/** Pushes the outbox and pulls server changes, one run at a time across tabs. */
@Injectable({ providedIn: 'root' })
export class SyncEngine {
  private readonly http = inject(HttpClient);
  private readonly dbs = inject(DbService);
  private readonly network = inject(NetworkService);
  private readonly auth = inject(AuthService);
  private readonly store = inject(SyncStore);
  private readonly injector = inject(Injector);

  private readonly running = signal(false);
  private readonly meta = liveSignal(db => db.meta.toArray(), []);
  private current: Promise<void> | null = null;
  private queued: Promise<void> | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private failures = 0;
  /** Bumped by stop(); a run that started under an older value must not write or reschedule. */
  private generation = 0;
  private stopped = false;
  private started = false;
  private detach: (() => void) | null = null;

  readonly pending: Signal<number> = this.store.pending;
  readonly lastSyncAt = computed(() => this.metaValue('lastSyncAt'));
  readonly lastError = computed(() => this.metaValue('lastError'));
  readonly state = computed<SyncState>(() => {
    if (this.auth.sessionExpired()) return 'needs-login';
    if (!this.network.online()) return 'offline';
    if (this.running()) return 'syncing';
    if (this.lastError()) return 'error';
    if (this.pending() > 0) return 'pending';
    return 'synced';
  });

  /** Runs a sync now; while one is running, waits for it and then runs once more. */
  runNow(): Promise<void> {
    if (this.queued) return this.queued;
    if (this.current) {
      this.queued = this.current.then(() => {
        this.queued = null;
        return this.startRun();
      });
      return this.queued;
    }
    return this.startRun();
  }

  /**
   * Begins reacting to logins: whenever a user's database is open and the session is valid, asks for
   * persistent storage and syncs, and keeps syncing on reconnect, focus and a timer. Call once at app start.
   */
  start(): void {
    if (this.started) return;
    this.started = true;
    let lastDb: AppDb | null = null;
    effect(
      () => {
        const db = this.dbs.db();
        const expired = this.auth.sessionExpired();
        if (db !== lastDb) {
          lastDb = db;
          this.failures = 0;
        }
        if (!db || expired) return;
        untracked(() => {
          this.resume();
          void navigator.storage?.persist?.()?.catch(() => {});
          this.trigger();
        });
      },
      { injector: this.injector },
    );
  }

  /**
   * Ends the current login's syncing: clears the timer and listeners, resets the backoff and makes any
   * run in flight give up. A later login (a new open database) starts syncing again.
   */
  stop(): void {
    this.stopped = true;
    this.generation++;
    this.failures = 0;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.detach?.();
    this.detach = null;
  }

  private resume(): void {
    this.stopped = false;
    if (this.detach) return;
    const onOnline = () => this.trigger();
    const onVisible = () => {
      if (document.visibilityState === 'visible') this.trigger();
    };
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisible);
    const interval = setInterval(() => this.trigger(), PERIODIC_MS);
    this.detach = () => {
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisible);
      clearInterval(interval);
    };
  }

  private trigger(): void {
    this.runNow().catch(() => {});
  }

  /** Replaces any earlier scheduled run. */
  schedule(delayMs: number): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.runNow();
    }, delayMs);
  }

  private startRun(): Promise<void> {
    const run = this.lockedRun().finally(() => {
      if (this.current === run) this.current = null;
    });
    this.current = run;
    return run;
  }

  private async lockedRun(): Promise<void> {
    // Only ever turns an unexpired session into an expired one, so a 401 isn't undone by a still-valid exp.
    if (!this.auth.sessionExpired()) this.auth.refreshExpiry();
    const db = this.dbs.db();
    if (this.stopped || this.auth.sessionExpired() || !this.network.online() || !db) return;
    const generation = this.generation;
    if (typeof navigator !== 'undefined' && navigator.locks) {
      await navigator.locks.request(LOCK_NAME, () => this.run(db, generation));
    } else {
      await this.run(db, generation);
    }
  }

  private checkLive(generation: number): void {
    if (generation !== this.generation) throw new RunAbandoned();
  }

  private async run(db: AppDb, generation: number): Promise<void> {
    this.checkLive(generation);
    this.running.set(true);
    try {
      const rejection = await this.push(db, generation);
      await this.pull(db, generation);
      this.checkLive(generation);
      await db.transaction('rw', db.meta, async () => {
        await db.meta.put({ key: 'lastSyncAt', value: new Date().toISOString() });
        if (rejection === null) await db.meta.delete('lastError');
      });
      this.failures = 0;
    } catch (err) {
      await this.fail(db, err, generation);
    } finally {
      this.running.set(false);
    }
  }

  /** Sends the outbox in order; returns the last rejection message, if any. */
  private async push(db: AppDb, generation: number): Promise<string | null> {
    let rejection: string | null = null;
    for (;;) {
      const batch = await db.outbox.orderBy('localSeq').limit(PUSH_BATCH).toArray();
      if (batch.length === 0) return rejection;
      const res = await firstValueFrom(
        this.http.post<PushResponse>('/api/sync/push', {
          mutations: batch.map(({ mutationId, table, op, record }) => ({ mutationId, table, op, record })),
        }),
      );
      this.checkLive(generation);
      const results = new Map(res.results.map(r => [r.mutationId, r]));
      const done: number[] = [];
      const rejected: OutboxEntry[] = [];
      let batchRejection: string | null = null;
      for (const entry of batch) {
        const result = results.get(entry.mutationId);
        if (!result) continue;
        done.push(entry.localSeq!);
        if (result.status === 'rejected') {
          rejected.push(entry);
          batchRejection = `${entry.table} change rejected: ${result.reason}`;
        }
      }
      await db.transaction('rw', [...syncedTables(db), db.outbox, db.meta], async () => {
        await db.outbox.bulkDelete(done);
        if (batchRejection === null) return;
        for (const { table, recordId } of rejected) {
          if (!(await hasPendingChange(db, table, recordId))) await db.table(table).delete(recordId);
        }
        await db.meta.bulkPut([
          { key: 'lastError', value: batchRejection },
          // The cursor may be past the server's version of these records, so pull everything again.
          { key: 'cursor', value: 0 },
        ]);
      });
      rejection = batchRejection ?? rejection;
      // Without this, entries the server didn't answer for would be sent again forever in this run.
      if (done.length < batch.length) throw new Error('The server skipped some changes');
    }
  }

  private async pull(db: AppDb, generation: number): Promise<void> {
    let cursor = ((await db.meta.get('cursor'))?.value as number | undefined) ?? 0;
    let hasMore = true;
    while (hasMore) {
      const page = await firstValueFrom(
        this.http.get<PullResponse>('/api/sync/pull', { params: { since: cursor } }),
      );
      this.checkLive(generation);
      // The outbox check and the write share a transaction with SyncStore's writes, so a local edit can't slip between them.
      await db.transaction('rw', [...syncedTables(db), db.outbox, db.meta], async () => {
        for (const table of SYNCED_TABLES) {
          for (const record of page.changes[table] ?? []) {
            if (await hasPendingChange(db, table, record.id)) continue;
            if (record.deleted) await db.table(table).delete(record.id);
            else await db.table(table).put(toLocal(table, record));
          }
        }
        await db.meta.put({ key: 'cursor', value: page.cursor });
      });
      cursor = page.cursor;
      hasMore = page.hasMore;
    }
  }

  private async fail(db: AppDb, err: unknown, generation: number): Promise<void> {
    if (generation !== this.generation) return;
    if (err instanceof HttpErrorResponse && err.status === 401) {
      this.auth.markSessionExpired();
      return;
    }
    if (!(err instanceof HttpErrorResponse && err.status === 0)) {
      try {
        await db.meta.put({ key: 'lastError', value: `Sync failed: ${describe(err)}` });
      } catch {
        // The database may have been closed or deleted mid-run (logout); the retry finds no database and stops.
      }
    }
    this.schedule(BACKOFF_MS[Math.min(this.failures, BACKOFF_MS.length - 1)]);
    this.failures++;
  }

  private metaValue(key: 'lastSyncAt' | 'lastError'): string | null {
    const value = this.meta().find(entry => entry.key === key)?.value;
    return typeof value === 'string' ? value : null;
  }
}

function syncedTables(db: AppDb) {
  return SYNCED_TABLES.map(name => db.table(name));
}

async function hasPendingChange(db: AppDb, table: SyncedTableName, recordId: string): Promise<boolean> {
  return (await db.outbox.where('[table+recordId]').equals([table, recordId]).count()) > 0;
}

/** Keeps the fields the device stores; drops server bookkeeping (userId, updatedSeq, deleted). */
function toLocal(table: SyncedTableName, record: SyncRecord): Record<string, unknown> {
  const local: Record<string, unknown> = {};
  for (const field of [...DEVICE_FIELDS[table], 'createdAt', 'updatedAt']) local[field] = record[field];
  return local;
}

function describe(err: unknown): string {
  if (err instanceof HttpErrorResponse) {
    const message = (err.error as { error?: unknown } | null)?.error;
    return typeof message === 'string' ? message : `HTTP ${err.status}`;
  }
  return err instanceof Error ? err.message : String(err);
}
