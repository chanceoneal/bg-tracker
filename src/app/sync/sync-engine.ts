import { Injectable, Injector, Signal, computed, effect, inject, signal, untracked } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { TimeoutError, firstValueFrom, timeout } from 'rxjs';

import { AuthService } from '../services/auth.service';
import { FriendEntry, FriendRating } from '../friends/friends.types';
import { openNights, sharers } from '../nights/night-rules';
import { GameNight, Night, NightGame, NightPerson } from '../nights/night.types';
import { AppDb, DEVICE_FIELDS, OutboxEntry, PULLED_FIELDS, PulledTableName, Rejection, SERVER_FIELDS, SyncedTableName } from './app-db';
import { DbService } from './db.service';
import { liveSignal } from './live-signal';
import { NetworkService } from './network.service';
import { SyncStore } from './sync-store';

export type SyncState = 'synced' | 'syncing' | 'pending' | 'offline' | 'needs-login' | 'error';

type PushResult = { mutationId: string; status: 'ok' } | { mutationId: string; status: 'rejected'; reason: string };
type PushResponse = { results: PushResult[] };
type SyncRecord = { id: string; deleted: boolean; createdAt: string; updatedAt: string } & Record<string, unknown>;
type PullResponse = { changes: Record<string, SyncRecord[]>; cursor: number; hasMore: boolean };

type FriendsResponse = {
  friends: Record<
    string,
    {
      changes: (Omit<FriendEntry, 'friendId'> & { deleted: boolean })[];
      /** Missing from a server older than game nights. */
      ratings?: (Omit<FriendRating, 'friendId'> & { deleted: boolean })[];
      cursor: number;
      hasMore: boolean;
    }
  >;
};
type NightsResponse = { nights: Night[] };

const LOCK_NAME = 'bg-tracker-sync';
const PUSH_BATCH = 100;
/** A request without an answer for this long counts as a lost connection; waiting on would hold the lock. */
const ANSWER_MS = 30_000;
const BACKOFF_MS = [5000, 15000, 60000, 300000];
const SYNCED_TABLES = Object.keys(DEVICE_FIELDS) as SyncedTableName[];

const PULLED_TABLES = Object.keys(PULLED_FIELDS) as PulledTableName[];

/** The run stopped because the API answered 401; the user has to log in again. */
class SessionExpired extends Error {}

/** The run belongs to a login that has since ended (stop() was called); it quietly gives up. */
class RunAbandoned extends Error {}

interface RunScope {
  generation: number;
  userId: string | null;
}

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
  /** Changes the server refused, kept until the user has seen them. */
  readonly rejections = computed(() => readRejections(this.meta().find(entry => entry.key === 'rejections')?.value));
  readonly state = computed<SyncState>(() => {
    if (this.auth.sessionExpired()) return 'needs-login';
    if (!this.network.online()) return 'offline';
    if (this.running()) return 'syncing';
    if (this.lastError() || this.rejections().length > 0) return 'error';
    if (this.pending() > 0) return 'pending';
    return 'synced';
  });

  /** Forgets rejections the user has seen; others, including ones that came in since, stay. */
  async dismissRejections(mutationIds: string[]): Promise<void> {
    const db = this.dbs.db();
    if (!db) return;
    try {
      await db.transaction('rw', db.meta, async () => {
        const stored = readRejections((await db.meta.get('rejections'))?.value);
        await db.meta.put({ key: 'rejections', value: stored.filter(r => !mutationIds.includes(r.mutationId)) });
      });
    } catch (err) {
      // They stay, and show again next time.
      console.error('Dismissing rejected changes failed', err);
    }
  }

  /** Runs a sync now; while one is running, waits for it and then runs once more. */
  runNow(): Promise<void> {
    if (this.queued) return this.queued;
    if (this.current) {
      // Whether the earlier run resolved or rejected, clear `queued` so later calls aren't stuck on it.
      this.queued = this.current
        .catch(() => {})
        .then(() => {
          this.queued = null;
          return this.startRun();
        });
      return this.queued;
    }
    return this.startRun();
  }

  /**
   * Reads the open game nights alone, for a night's screen that is open. Does nothing while a sync is
   * running, which reads them too. A failure is left for the next time.
   */
  async refreshNights(): Promise<void> {
    if (this.current) return;
    await this.startRun(async (db, scope) => {
      try {
        const cursors = Object.keys(await readFriendCursors(db));
        await this.pullNights(db, scope);
        if ((await this.shownAccounts(db)).some(id => !cursors.includes(id))) await this.pullFriendLists(db, scope);
      } catch (err) {
        if (!(err instanceof RunAbandoned)) console.error('Reading game nights failed', err);
      }
    });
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
          this.abandonRuns();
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
    this.abandonRuns();
    this.failures = 0;
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.detach?.();
    this.detach = null;
  }

  /** Makes every run in flight give up quietly; it must not touch state the next login owns. */
  private abandonRuns(): void {
    this.generation++;
    this.running.set(false);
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
      this.trigger();
    }, delayMs);
  }

  private startRun(work = (db: AppDb, scope: RunScope) => this.run(db, scope)): Promise<void> {
    const run = this.lockedRun(work).finally(() => {
      if (this.current === run) this.current = null;
    });
    this.current = run;
    return run;
  }

  private async lockedRun(work: (db: AppDb, scope: RunScope) => Promise<void>): Promise<void> {
    // Only ever turns an unexpired session into an expired one, so a 401 isn't undone by a still-valid exp.
    if (!this.auth.sessionExpired()) this.auth.refreshExpiry();
    const db = this.dbs.db();
    if (this.stopped || this.auth.sessionExpired() || !this.network.online() || !db) return;
    // The run belongs to this login only: its generation, and the user whose token must still be stored.
    const scope: RunScope = { generation: this.generation, userId: this.auth.user()?.id ?? null };
    if (typeof navigator !== 'undefined' && navigator.locks) {
      await navigator.locks.request(LOCK_NAME, () => work(db, scope));
    } else {
      await work(db, scope);
    }
  }

  /**
   * Throws unless this run's login is still the current one: no stop() or user change since it began, and
   * the token in localStorage (which another tab can replace) is still this user's.
   */
  private checkLive(scope: RunScope): void {
    if (scope.generation !== this.generation || scope.userId === null || this.auth.tokenUserId() !== scope.userId) {
      throw new RunAbandoned();
    }
  }

  private async run(db: AppDb, scope: RunScope): Promise<void> {
    try {
      this.checkLive(scope);
      this.running.set(true);
      await this.push(db, scope);
      await this.pull(db, scope);
      await this.pullNights(db, scope).catch(err => {
        // Left for the next run, like friends' lists: the user's own data has synced.
        if (err instanceof RunAbandoned) throw err;
        console.error('Reading game nights failed', err);
      });
      await this.pullFriendLists(db, scope);
      this.checkLive(scope);
      await db.transaction('rw', db.meta, async () => {
        await db.meta.put({ key: 'lastSyncAt', value: new Date().toISOString() });
        await db.meta.delete('lastError');
      });
      this.failures = 0;
    } catch (err) {
      await this.fail(db, err, scope);
    } finally {
      if (scope.generation === this.generation) this.running.set(false);
    }
  }

  /** Sends the outbox in order. Refused changes are undone here and kept as `rejections`. */
  private async push(db: AppDb, scope: RunScope): Promise<void> {
    for (;;) {
      const batch = await db.outbox.orderBy('localSeq').limit(PUSH_BATCH).toArray();
      if (batch.length === 0) return;
      this.checkLive(scope);
      const res = await firstValueFrom(
        this.http
          .post<PushResponse>('/api/sync/push', {
            mutations: batch.map(({ mutationId, table, op, record }) => ({ mutationId, table, op, record })),
          })
          .pipe(timeout(ANSWER_MS)),
      );
      this.checkLive(scope);
      const results = new Map(res.results.map(r => [r.mutationId, r]));
      const done: number[] = [];
      const rejected: { entry: OutboxEntry; reason: string }[] = [];
      for (const entry of batch) {
        const result = results.get(entry.mutationId);
        if (!result) continue;
        done.push(entry.localSeq!);
        if (result.status === 'rejected') rejected.push({ entry, reason: result.reason });
      }
      await db.transaction('rw', [...syncedTables(db), db.outbox, db.meta], async () => {
        await db.outbox.bulkDelete(done);
        if (rejected.length === 0) return;
        const rejections = readRejections((await db.meta.get('rejections'))?.value);
        // All names first: the loop below removes the records.
        for (const { entry, reason } of rejected) {
          rejections.push({ mutationId: entry.mutationId, message: rejectionMessage(await changeName(db, entry), reason) });
        }
        for (const { table, recordId } of rejected.map(r => r.entry)) {
          if (!(await hasPendingChange(db, table, recordId))) await db.table(table).delete(recordId);
        }
        await db.meta.bulkPut([
          { key: 'rejections', value: rejections },
          // The cursor may be past the server's version of these records, so pull everything again.
          { key: 'cursor', value: 0 },
        ]);
      });
      // Without this, entries the server didn't answer for would be sent again forever in this run.
      if (done.length < batch.length) throw new Error('The server skipped some changes');
    }
  }

  private async pull(db: AppDb, scope: RunScope): Promise<void> {
    let cursor = ((await db.meta.get('cursor'))?.value as number | undefined) ?? 0;
    let hasMore = true;
    while (hasMore) {
      this.checkLive(scope);
      const page = await firstValueFrom(
        this.http.get<PullResponse>('/api/sync/pull', { params: { since: cursor } }).pipe(timeout(ANSWER_MS)),
      );
      this.checkLive(scope);
      // The outbox check and the write share a transaction with SyncStore's writes, so a local edit can't slip between them.
      const pulled = PULLED_TABLES.map(name => db.table(name));
      await db.transaction('rw', [...syncedTables(db), ...pulled, db.photoBlobs, db.outbox, db.meta], async () => {
        for (const table of PULLED_TABLES) {
          for (const record of page.changes[table] ?? []) {
            if (table === 'shared_plays') await dropSharedPhotos(db, record);
            if (record.deleted) await db.table(table).delete(record.id);
            else await db.table(table).put(pick(record, PULLED_FIELDS[table]));
          }
        }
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

  /**
   * Reads the open nights, whole. One that is left out is over, or the user is no longer there, so it
   * goes. Records with changes still to send keep them.
   */
  private async pullNights(db: AppDb, scope: RunScope): Promise<void> {
    this.checkLive(scope);
    const { nights } = await firstValueFrom(this.http.get<NightsResponse>('/api/nights').pipe(timeout(ANSWER_MS)));
    this.checkLive(scope);
    await db.transaction('rw', [db.game_nights, db.night_people, db.night_games, db.outbox], async () => {
      const outbox = await db.outbox.toArray();
      const pending = (table: SyncedTableName) => new Set(outbox.filter(e => e.table === table).map(e => e.recordId));

      const [ownNights, ownPeople, ownGames] = [pending('game_nights'), pending('night_people'), pending('night_games')];
      const local = new Map((await db.game_nights.toArray()).map(night => [night.id, night]));
      const kept = new Set([...nights.map(night => night.id), ...ownNights]);
      await db.game_nights.bulkDelete([...local.keys()].filter(id => !kept.has(id)));
      await db.game_nights.bulkPut(
        nights.map(({ people: _, games: __, ...night }): GameNight => {
          const mine = ownNights.has(night.id) ? local.get(night.id) : undefined;
          return mine ? { ...night, hostUserId: mine.hostUserId, endedAt: mine.endedAt } : night;
        }),
      );

      const replace = async <T extends NightPerson | NightGame>(table: 'night_people' | 'night_games', sent: T[], own: Set<string>) => {
        const ids = new Set(sent.map(record => record.id));
        const rows = (await db.table(table).toArray()) as T[];
        await db.table(table).bulkDelete(rows.filter(r => !kept.has(r.nightId) || (!ids.has(r.id) && !own.has(r.id))).map(r => r.id));
        await db.table(table).bulkPut(sent.filter(record => !own.has(record.id)));
      };
      await replace('night_people', nights.flatMap(night => night.people), ownPeople);
      await replace('night_games', nights.flatMap(night => night.games), ownGames);
    });
  }

  /** Accounts whose lists this user may see: friends, and people at an open night who show theirs. */
  private async shownAccounts(db: AppDb): Promise<string[]> {
    const me = this.auth.user()?.id ?? '';
    const [links, nights, people, games] = await Promise.all([
      db.friend_links.toArray(),
      db.game_nights.toArray(),
      db.night_people.toArray(),
      db.night_games.toArray(),
    ]);
    const friends = links.filter(l => l.status === 'friends').map(l => l.friendId);
    return [...new Set([...friends, ...sharers(openNights(nights, people, games, me, Date.now()), me)])];
  }

  /**
   * Deletes the lists, ratings and cursors of anyone whose lists the user may no longer see. Works
   * offline, for a night that has run out. Returns the cursors that are left.
   */
  async forgetOthers(db: AppDb): Promise<Record<string, number>> {
    return db.transaction(
      'rw',
      [db.friend_links, db.game_nights, db.night_people, db.night_games, db.friend_entries, db.friend_ratings, db.meta],
      async () => {
        const shown = new Set(await this.shownAccounts(db));
        const known = await readFriendCursors(db);
        const current = Object.fromEntries(Object.entries(known).filter(([id]) => shown.has(id)));
        if (Object.keys(current).length < Object.keys(known).length) {
          await db.friend_entries.filter(entry => !shown.has(entry.friendId)).delete();
          await db.friend_ratings.filter(rating => !shown.has(rating.friendId)).delete();
          await db.meta.put({ key: 'friendCursors', value: current });
        }
        return current;
      },
    );
  }

  /**
   * Reads the lists and ratings of friends and of people at a night, each from its own cursor, and
   * drops those the user may no longer see. A failure is left for the next run: the user's own data
   * has synced.
   */
  private async pullFriendLists(db: AppDb, scope: RunScope): Promise<void> {
    try {
      for (let more = true; more; ) {
        this.checkLive(scope);
        const cursors = await this.forgetOthers(db);
        if ((await this.shownAccounts(db)).length === 0) return;
        const page = await firstValueFrom(
          this.http.post<FriendsResponse>('/api/friends/collections', { cursors }).pipe(timeout(ANSWER_MS)),
        );
        this.checkLive(scope);
        await db.transaction('rw', [db.friend_entries, db.friend_ratings, db.meta], async () => {
          for (const [friendId, { changes, ratings = [] }] of Object.entries(page.friends)) {
            for (const [table, records] of [['friend_entries', changes], ['friend_ratings', ratings]] as const) {
              await db.table(table).bulkDelete(records.filter(r => r.deleted).map(r => r.id));
              await db.table(table).bulkPut(records.filter(r => !r.deleted).map(({ deleted: _, ...record }) => ({ ...record, friendId })));
            }
          }
          const read = Object.fromEntries(Object.entries(page.friends).map(([id, { cursor }]) => [id, cursor]));
          await db.meta.put({ key: 'friendCursors', value: { ...cursors, ...read } });
        });
        more = Object.values(page.friends).some(friend => friend.hasMore);
      }
    } catch (err) {
      if (err instanceof RunAbandoned) throw err;
      console.error('Reading friends’ lists failed', err);
    }
  }

  private async fail(db: AppDb, err: unknown, scope: RunScope): Promise<void> {
    // An abandoned run changes nothing: no 401 handling, no error record, no backoff.
    if (err instanceof RunAbandoned) return;
    try {
      this.checkLive(scope);
    } catch {
      return;
    }
    // The auth interceptor marks the session expired, and only if the refused token is still the stored one.
    if (err instanceof HttpErrorResponse && err.status === 401) return;
    if (!unreachable(err)) {
      try {
        await db.meta.put({ key: 'lastError', value: `Sync failed: ${describe(err)}` });
      } catch {
        // The database may have been closed or deleted mid-run (logout); the retry finds no database and stops.
      }
      // The write above can outlast a logout or user switch.
      try {
        this.checkLive(scope);
      } catch {
        return;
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
  return pick(record, [...DEVICE_FIELDS[table], ...(SERVER_FIELDS[table] ?? [])]);
}

/** These fields and the record's dates; a field the server leaves out becomes null. */
function pick(record: SyncRecord, fields: string[]): Record<string, unknown> {
  return Object.fromEntries([...fields, 'createdAt', 'updatedAt'].map(field => [field, record[field] ?? null]));
}

/** Deletes the device's copies of photos a shared play had and no longer has, all of them once it is gone. */
async function dropSharedPhotos(db: AppDb, record: SyncRecord): Promise<void> {
  const before = await db.shared_plays.get(record.id);
  if (!before) return;
  const kept = new Set(record.deleted ? [] : (record['photos'] as { id: string }[]).map(photo => photo.id));
  await db.photoBlobs.bulkDelete(before.photos.map(photo => photo.id).filter(id => !kept.has(id)));
}

async function readFriendCursors(db: AppDb): Promise<Record<string, number>> {
  const value = (await db.meta.get('friendCursors'))?.value;
  return value && typeof value === 'object' ? (value as Record<string, number>) : {};
}

/** No answer came: the connection is gone or too poor, which isn't a problem to report. */
function unreachable(err: unknown): boolean {
  return err instanceof TimeoutError || (err instanceof HttpErrorResponse && err.status === 0);
}

/** The stored value, or an empty list when it isn't one this version wrote. */
function readRejections(value: unknown): Rejection[] {
  return Array.isArray(value) ? value.filter(r => typeof r?.mutationId === 'string' && typeof r?.message === 'string') : [];
}

/** What the user calls the changed record; null when neither the change nor the record has a name. */
async function changeName(db: AppDb, entry: OutboxEntry): Promise<string | null> {
  const local = (await db.table(entry.table).get(entry.recordId)) as { name?: unknown; gameName?: unknown } | undefined;
  for (const name of [entry.record['name'], entry.record['gameName'], local?.name, local?.gameName]) {
    if (typeof name === 'string' && name.trim()) return name;
  }
  return null;
}

function rejectionMessage(name: string | null, reason: string): string {
  return `${name === null ? 'A change' : `A change to "${name}"`} couldn't be saved: ${reason}`;
}

function describe(err: unknown): string {
  if (err instanceof HttpErrorResponse) {
    const message = (err.error as { error?: unknown } | null)?.error;
    return typeof message === 'string' ? message : `HTTP ${err.status}`;
  }
  return err instanceof Error ? err.message : String(err);
}
