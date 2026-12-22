import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import Dexie from 'dexie';

import { answerNights, openOnServer } from '../../testing/nights';
import { fakeToken } from '../../testing/tokens';
import { authInterceptor } from '../services/auth.interceptor';
import { AuthService } from '../services/auth.service';
import { DbService } from './db.service';
import { SyncEngine } from './sync-engine';
import { SyncStore } from './sync-store';

@Component({ template: '' })
class Blank {}

const realSetTimeout = globalThis.setTimeout;
const PUSH = '/api/sync/push';
const PULL = '/api/sync/pull';

describe('SyncEngine', () => {
  let auth: AuthService;
  let dbs: DbService;
  let store: SyncStore;
  let engine: SyncEngine;
  let http: HttpTestingController;

  beforeEach(() => {
    openOnServer.nights = [];
    localStorage.clear();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    TestBed.configureTestingModule({
      providers: [provideHttpClient(withInterceptors([authInterceptor, answerNights])), provideHttpClientTesting(), provideRouter([{ path: 'games', component: Blank }, { path: 'play', component: Blank }])],
    });
    auth = TestBed.inject(AuthService);
    dbs = TestBed.inject(DbService);
    http = TestBed.inject(HttpTestingController);
    const exp = Math.floor(Date.now() / 1000) + 3600;
    auth.login({ email: 'A@b.co', password: 'hunter22' });
    http
      .expectOne('/api/auth/login')
      .flush({ token: fakeToken(exp, { userId: 'A' }), user: { id: 'A', email: 'A@b.co', username: 'A' } });
    TestBed.tick();
    store = TestBed.inject(SyncStore);
    engine = TestBed.inject(SyncEngine);
  });

  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    dbs.db()?.close();
    await Dexie.delete('bg-tracker-A');
  });

  /**
   * One real macrotask, plus any zero-delay fake timers that are due now (Dexie's live queries use
   * setTimeout(…, 0)). Timers set for later, like the backoff, stay held.
   */
  async function tick(): Promise<void> {
    TestBed.tick();
    await vi.advanceTimersByTimeAsync(0);
    await new Promise(resolve => realSetTimeout(resolve, 0));
  }

  /** Lets Dexie (real setImmediate inside fake-indexeddb) and HTTP plumbing catch up. */
  async function settle(rounds = 20): Promise<void> {
    for (let i = 0; i < rounds; i++) await tick();
  }

  async function nextRequest(url: string): Promise<TestRequest> {
    for (let i = 0; i < 200; i++) {
      const found = http.match(req => req.url === url);
      if (found.length > 1) throw new Error(`${found.length} parallel requests to ${url}`);
      if (found.length === 1) return found[0];
      await tick();
    }
    throw new Error(`No request to ${url}`);
  }

  async function until(check: () => void): Promise<void> {
    let last: unknown;
    for (let i = 0; i < 200; i++) {
      TestBed.tick();
      try {
        check();
        return;
      } catch (err) {
        last = err;
      }
      await tick();
    }
    throw last;
  }

  const emptyPage = (cursor = 0) => ({ changes: { placeholder_games: [] }, cursor, hasMore: false });
  const allOk = (req: TestRequest) =>
    req.flush({
      results: req.request.body.mutations.map((m: { mutationId: string }) => ({ mutationId: m.mutationId, status: 'ok' })),
    });
  const serverRecord = (id: string, name: string, deleted = false) => ({
    id,
    userId: 'A',
    updatedSeq: 3,
    deleted,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-02T00:00:00.000Z',
    name,
    matchedBggId: null,
  });
  const placeholder = (id: string, name: string) => ({ id, name, matchedBggId: null, updatedAt: 'x' });

  it('pushes the outbox in order and clears acknowledged entries', async () => {
    await store.upsert('placeholder_games', placeholder('p1', 'One'));
    await store.upsert('placeholder_games', placeholder('p2', 'Two'));
    await store.remove('placeholder_games', 'p1');
    const queued = await dbs.current().outbox.orderBy('localSeq').toArray();

    const run = engine.runNow();
    const push = await nextRequest(PUSH);
    expect(push.request.method).toBe('POST');
    expect(push.request.body).toEqual({
      mutations: queued.map(e => ({ mutationId: e.mutationId, table: e.table, op: e.op, record: e.record })),
    });
    expect(push.request.body.mutations.map((m: { op: string }) => m.op)).toEqual(['upsert', 'upsert', 'delete']);
    allOk(push);
    const pull = await nextRequest(PULL);
    expect(pull.request.params.get('since')).toBe('0');
    pull.flush(emptyPage());
    await run;

    const db = dbs.current();
    expect(await db.outbox.count()).toBe(0);
    expect((await db.meta.get('lastSyncAt'))?.value).toEqual(expect.any(String));
    await until(() => {
      expect(engine.state()).toBe('synced');
      expect(engine.lastSyncAt()).toEqual(expect.any(String));
    });
  });

  it('pushes at most 100 changes per request', async () => {
    const db = dbs.current();
    await db.outbox.bulkAdd(
      Array.from({ length: 101 }, (_, i) => ({
        mutationId: `m${i}`,
        table: 'placeholder_games' as const,
        op: 'upsert' as const,
        recordId: `p${i}`,
        record: { id: `p${i}`, name: `G${i}`, matchedBggId: null },
        attempts: 0,
      })),
    );

    const run = engine.runNow();
    const first = await nextRequest(PUSH);
    expect(first.request.body.mutations).toHaveLength(100);
    expect(first.request.body.mutations[0].mutationId).toBe('m0');
    allOk(first);
    const second = await nextRequest(PUSH);
    expect(second.request.body.mutations.map((m: { mutationId: string }) => m.mutationId)).toEqual(['m100']);
    allOk(second);
    (await nextRequest(PULL)).flush(emptyPage());
    await run;
    expect(await db.outbox.count()).toBe(0);
  });

  const ONE = 'A change to "One" couldn\'t be saved: Name is taken';
  const TWO = 'A change to "Two" couldn\'t be saved: Name is required';

  /** Rejects the next push: each change with the reason for its record, if it has one. */
  async function rejectNext(reasons: Record<string, string>): Promise<void> {
    const push = await nextRequest(PUSH);
    push.flush({
      results: push.request.body.mutations.map((m: { mutationId: string; record: { id: string } }) =>
        reasons[m.record.id]
          ? { mutationId: m.mutationId, status: 'rejected', reason: reasons[m.record.id] }
          : { mutationId: m.mutationId, status: 'ok' },
      ),
    });
  }

  it('drops a rejected entry and keeps the notice through successful runs until it is dismissed', async () => {
    await store.upsert('placeholder_games', placeholder('p1', 'One'));
    await store.upsert('placeholder_games', placeholder('p2', 'Two'));

    let run = engine.runNow();
    await rejectNext({ p2: 'Name is required' });
    (await nextRequest(PULL)).flush(emptyPage());
    await run;

    const db = dbs.current();
    expect(await db.outbox.count()).toBe(0);
    const shown = () => engine.rejections().map(r => r.message);
    await until(() => {
      expect(shown()).toEqual([TWO]);
      expect(engine.state()).toBe('error');
      expect(engine.lastError()).toBeNull();
    });

    run = engine.runNow();
    (await nextRequest(PULL)).flush(emptyPage());
    await run;
    await settle();
    expect(shown()).toEqual([TWO]);
    expect(engine.state()).toBe('error');

    // Another rejection is kept beside it, and dismissing one leaves the other.
    const first = engine.rejections()[0].mutationId;
    await store.upsert('placeholder_games', placeholder('p1', 'One'));
    run = engine.runNow();
    await rejectNext({ p1: 'Name is taken' });
    (await nextRequest(PULL)).flush(emptyPage());
    await run;
    await until(() => expect(shown()).toEqual([TWO, ONE]));

    await engine.dismissRejections([first]);
    await until(() => expect(shown()).toEqual([ONE]));
    expect(engine.state()).toBe('error');
    await engine.dismissRejections(engine.rejections().map(r => r.mutationId));
    await until(() => {
      expect(shown()).toEqual([]);
      expect(engine.state()).toBe('synced');
    });
  });

  it('keeps every rejection of one request, and has words for a change without a name', async () => {
    await store.upsert('placeholder_games', placeholder('p1', 'One'));
    await store.upsert('placeholder_games', placeholder('p2', 'Two'));
    await store.remove('placeholder_games', 'p3');

    const run = engine.runNow();
    await rejectNext({ p1: 'Name is taken', p2: 'Name is required', p3: 'Not yours' });
    (await nextRequest(PULL)).flush(emptyPage());
    await run;
    await until(() =>
      expect(engine.rejections().map(r => r.message)).toEqual([ONE, TWO, "A change couldn't be saved: Not yours"]),
    );
  });

  it('a successful run clears a failed-sync error but not a rejection', async () => {
    await store.upsert('placeholder_games', placeholder('p2', 'Two'));
    const failing = engine.runNow();
    await rejectNext({ p2: 'Name is required' });
    (await nextRequest(PULL)).flush({ error: 'Internal error' }, { status: 500, statusText: 'Server Error' });
    await failing;
    await until(() => expect(engine.lastError()).toBe('Sync failed: Internal error'));
    expect(engine.rejections().map(r => r.message)).toEqual([TWO]);

    const run = engine.runNow();
    (await nextRequest(PULL)).flush(emptyPage());
    await run;
    await until(() => expect(engine.lastError()).toBeNull());
    expect(engine.rejections().map(r => r.message)).toEqual([TWO]);
  });

  it('reads errors stored in older or unknown formats without breaking', async () => {
    const meta = dbs.current().meta;
    await meta.put({ key: 'lastError', value: 'placeholder_games change rejected: Nope' });
    await until(() => expect(engine.state()).toBe('error'));
    expect(engine.lastError()).toBe('placeholder_games change rejected: Nope');

    await meta.bulkPut([
      { key: 'lastError', value: { message: 'odd' } },
      { key: 'rejections', value: 'odd' },
    ]);
    await until(() => expect(engine.state()).toBe('synced'));
    expect(engine.rejections()).toEqual([]);

    // A new rejection still gets through, and a successful run clears the old error.
    await meta.put({ key: 'lastError', value: 'placeholder_games change rejected: Nope' });
    await store.upsert('placeholder_games', placeholder('p2', 'Two'));
    const run = engine.runNow();
    await rejectNext({ p2: 'Name is required' });
    (await nextRequest(PULL)).flush(emptyPage());
    await run;
    await until(() => {
      expect(engine.rejections().map(r => r.message)).toEqual([TWO]);
      expect(engine.lastError()).toBeNull();
    });
  });

  it('gives up on a push without an answer after 30 s, and a later run sends the same change', async () => {
    await store.upsert('placeholder_games', placeholder('p1', 'One'));

    let done = false;
    const run = engine.runNow().then(() => (done = true));
    const push = await nextRequest(PUSH);
    const { mutationId } = push.request.body.mutations[0];
    await vi.advanceTimersByTimeAsync(29_000);
    await settle();
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1000);
    await until(() => expect(done).toBe(true));
    await run;
    expect(push.cancelled).toBe(true);
    await until(() => expect(engine.state()).toBe('pending'));
    expect(engine.lastError()).toBeNull();

    await vi.advanceTimersByTimeAsync(5000);
    const again = await nextRequest(PUSH);
    expect(again.request.body.mutations.map((m: { mutationId: string }) => m.mutationId)).toEqual([mutationId]);
    allOk(again);
    (await nextRequest(PULL)).flush(emptyPage());
    await until(() => expect(engine.state()).toBe('synced'));
  });

  it('gives up on a pull without an answer after 30 s and tries again', async () => {
    let done = false;
    void engine.runNow().then(() => (done = true));
    const pull = await nextRequest(PULL);
    await vi.advanceTimersByTimeAsync(30_000);
    await until(() => expect(done).toBe(true));
    expect(pull.cancelled).toBe(true);
    expect(engine.lastError()).toBeNull();

    await vi.advanceTimersByTimeAsync(5000);
    (await nextRequest(PULL)).flush(emptyPage());
    await settle();
  });

  it('keeps the outbox and backs off 5s, 15s, 60s, 300s on network failure', async () => {
    await store.upsert('placeholder_games', placeholder('p1', 'One'));

    const failNext = async () => (await nextRequest(PUSH)).error(new ProgressEvent('error'));

    let run = engine.runNow();
    await failNext();
    await run;
    expect(await dbs.current().outbox.count()).toBe(1);
    await until(() => expect(engine.state()).toBe('pending'));

    for (const delay of [5000, 15000, 60000, 300000, 300000]) {
      await vi.advanceTimersByTimeAsync(delay - 1);
      await settle();
      http.expectNone(PUSH);
      await vi.advanceTimersByTimeAsync(1);
      await failNext();
      await settle();
    }
    expect(await dbs.current().outbox.count()).toBe(1);

    // A successful run resets the backoff.
    await vi.advanceTimersByTimeAsync(300000);
    allOk(await nextRequest(PUSH));
    (await nextRequest(PULL)).flush(emptyPage());
    await settle();
    await store.upsert('placeholder_games', placeholder('p2', 'Two'));
    run = engine.runNow();
    await failNext();
    await run;
    await vi.advanceTimersByTimeAsync(4999);
    await settle();
    http.expectNone(PUSH);
    await vi.advanceTimersByTimeAsync(1);
    allOk(await nextRequest(PUSH));
    (await nextRequest(PULL)).flush(emptyPage());
    await settle();
  });

  it('goes to error on a server failure, keeps the outbox and retries', async () => {
    await store.upsert('placeholder_games', placeholder('p1', 'One'));

    const run = engine.runNow();
    (await nextRequest(PUSH)).flush({ error: 'Internal error' }, { status: 500, statusText: 'Server Error' });
    await run;

    expect(await dbs.current().outbox.count()).toBe(1);
    await until(() => {
      expect(engine.state()).toBe('error');
      expect(engine.lastError()).toBe('Sync failed: Internal error');
    });
    await vi.advanceTimersByTimeAsync(5000);
    allOk(await nextRequest(PUSH));
    (await nextRequest(PULL)).flush(emptyPage());
    await settle();
    await until(() => expect(engine.state()).toBe('synced'));
  });

  it('does not overwrite a record that still has a pending change', async () => {
    const run = engine.runNow();
    const pull = await nextRequest(PULL);
    // The user edits p1 while the pull is in flight.
    await store.upsert('placeholder_games', placeholder('p1', 'Local name'));
    pull.flush({
      changes: {
        placeholder_games: [serverRecord('p1', 'Server name'), serverRecord('p2', 'From server')],
      },
      cursor: 3,
      hasMore: false,
    });
    await run;

    const db = dbs.current();
    expect((await db.placeholder_games.get('p1'))?.name).toBe('Local name');
    expect(await db.outbox.count()).toBe(1);
    expect(await db.placeholder_games.get('p2')).toEqual({
      id: 'p2',
      name: 'From server',
      matchedBggId: null,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-02T00:00:00.000Z',
    });
  });

  it("keeps a photo record's server fields from a pull and never sends them", async () => {
    const run = engine.runNow();
    const record = {
      id: 'f1', playId: 'p1', width: 2000, height: 1500, bytes: 4, takenAt: 't', uploaded: 1,
      userId: 'A', updatedSeq: 3, deleted: false, createdAt: 'c', updatedAt: 'u',
    };
    (await nextRequest(PULL)).flush({ changes: { play_photos: [record] }, cursor: 3, hasMore: false });
    await run;

    const db = dbs.current();
    expect(await db.play_photos.get('f1')).toEqual({
      id: 'f1', playId: 'p1', width: 2000, height: 1500, bytes: 4, takenAt: 't', uploaded: 1, createdAt: 'c', updatedAt: 'u',
    });
    await store.upsert('play_photos', { ...(await db.play_photos.get('f1'))!, width: 1000 });
    expect((await db.outbox.toArray())[0].record).toEqual({ id: 'f1', playId: 'p1', width: 1000, height: 1500, bytes: 4, takenAt: 't' });
  });

  it('removes a local record when a tombstone arrives', async () => {
    const db = dbs.current();
    await db.placeholder_games.put({ id: 'p1', name: 'Old', matchedBggId: null, updatedAt: 'u' });

    const run = engine.runNow();
    (await nextRequest(PULL)).flush({
      changes: { placeholder_games: [serverRecord('p1', 'Old', true)] },
      cursor: 3,
      hasMore: false,
    });
    await run;

    expect(await db.placeholder_games.get('p1')).toBeUndefined();
  });

  it('pages until hasMore is false and saves the cursor', async () => {
    const db = dbs.current();
    let run = engine.runNow();
    const first = await nextRequest(PULL);
    expect(first.request.params.get('since')).toBe('0');
    first.flush({ changes: { placeholder_games: [serverRecord('p1', 'One')] }, cursor: 5, hasMore: true });
    const second = await nextRequest(PULL);
    expect(second.request.params.get('since')).toBe('5');
    expect((await db.meta.get('cursor'))?.value).toBe(5);
    expect(await db.meta.get('lastSyncAt')).toBeUndefined();
    second.flush({ changes: { placeholder_games: [serverRecord('p2', 'Two')] }, cursor: 9, hasMore: false });
    await run;

    expect((await db.meta.get('cursor'))?.value).toBe(9);
    expect(await db.placeholder_games.count()).toBe(2);

    run = engine.runNow();
    const next = await nextRequest(PULL);
    expect(next.request.params.get('since')).toBe('9');
    next.flush(emptyPage(9));
    await run;
  });

  describe('friends', () => {
    const LISTS = '/api/friends/collections';
    const link = (deleted = false) => ({
      id: 'l1', userId: 'A', updatedSeq: 4, deleted, createdAt: '', updatedAt: '', friendId: 'B', friendName: 'Bo', status: 'friends',
    });
    const entry = (id: string, deleted = false) => ({ id, bggId: 13, list: 'owned', name: 'Catan', kind: 'base', deleted, createdAt: '', updatedAt: '' });

    it('reads each friend’s lists from its own cursor, and drops them when the friendship ends', async () => {
      const db = dbs.current();
      const run = engine.runNow();
      (await nextRequest(PULL)).flush({ changes: { friend_links: [link()] }, cursor: 4, hasMore: false });
      const first = await nextRequest(LISTS);
      expect(first.request.body).toEqual({ cursors: {} });
      first.flush({ friends: { B: { changes: [entry('e1'), entry('e2')], cursor: 7, hasMore: true } } });
      const second = await nextRequest(LISTS);
      expect(second.request.body).toEqual({ cursors: { B: 7 } });
      second.flush({ friends: { B: { changes: [entry('e1', true)], cursor: 9, hasMore: false } } });
      await settle();
      await run;
      expect(await db.friend_entries.toArray()).toMatchObject([{ id: 'e2', friendId: 'B', name: 'Catan' }]);

      const later = engine.runNow();
      (await nextRequest(PULL)).flush({ changes: { friend_links: [link(true)] }, cursor: 10, hasMore: false });
      await settle();
      await later;
      expect(await db.friend_entries.count()).toBe(0);
      expect((await db.meta.get('friendCursors'))?.value).toEqual({});
    });

    const now = () => new Date().toISOString();
    const nightWith = (sharesLists: boolean | null) => {
      const at = (id: string, userId: string, shares: boolean | null) => ({ id, nightId: 'n', userId, name: userId, sharesLists: shares, createdAt: now(), updatedAt: now() });
      return {
        id: 'n', startedBy: 'A', hostUserId: 'A', startedAt: now(), endedAt: null, lastActivityAt: now(), plays: [], createdAt: now(), updatedAt: now(),
        people: [at('pa', 'A', null), at('pc', 'C', sharesLists)], games: [],
      };
    };
    const rating = (id: string, deleted = false) => ({ id, bggId: 13, rating: 8, deleted, createdAt: '', updatedAt: '' });

    it('reads lists and ratings of someone at a night who shows them, until the night is gone', async () => {
      const db = dbs.current();
      openOnServer.nights = [nightWith(null)];
      let run = engine.runNow();
      (await nextRequest(PULL)).flush(emptyPage(1));
      await settle();
      await run;
      http.expectNone(LISTS);

      openOnServer.nights = [nightWith(true)];
      run = engine.refreshNights();
      const lists = await nextRequest(LISTS);
      expect(lists.request.body).toEqual({ cursors: {} });
      lists.flush({ friends: { C: { changes: [entry('e1')], ratings: [rating('r1')], cursor: 7, hasMore: false } } });
      await settle();
      await run;
      expect(await db.friend_ratings.toArray()).toMatchObject([{ id: 'r1', friendId: 'C', rating: 8 }]);

      openOnServer.nights = [];
      run = engine.refreshNights();
      await settle();
      await run;
      expect(await db.night_people.count()).toBe(0);
      await engine.forgetOthers(db);
      expect([await db.friend_entries.count(), await db.friend_ratings.count()]).toEqual([0, 0]);
      expect((await db.meta.get('friendCursors'))?.value).toEqual({});
    });

    it('forgets the lists offline once the night has run out', async () => {
      const db = dbs.current();
      const { people, games: _, ...night } = nightWith(true);
      const old = new Date(Date.now() - 13 * 3_600_000).toISOString();
      await db.game_nights.put({ ...night, lastActivityAt: old, updatedAt: old });
      await db.night_people.bulkPut(people.map(p => ({ ...p, updatedAt: old })));
      await db.friend_entries.put({ ...entry('e1'), friendId: 'C' } as never);
      await db.meta.put({ key: 'friendCursors', value: { C: 7 } });
      await engine.forgetOthers(db);
      expect(await db.friend_entries.count()).toBe(0);
    });

    it('keeps changes to a night that are still to be sent', async () => {
      const db = dbs.current();
      const { people, games: _, ...night } = nightWith(null);
      await db.game_nights.put(night);
      await db.night_people.bulkPut(people);
      await store.apply([
        { op: 'upsert', table: 'game_nights', record: { ...night, hostUserId: 'C' } },
        { op: 'upsert', table: 'night_games', record: { id: 'g1', nightId: 'n', bggId: 1, name: 'Azul', kind: 'base', ownerId: null } },
        { op: 'remove', table: 'night_people', id: 'pc' },
      ]);
      openOnServer.nights = [nightWith(null)];
      const run = engine.refreshNights();
      await settle();
      await run;
      expect((await db.game_nights.get('n'))!.hostUserId).toBe('C');
      expect(await db.night_games.count()).toBe(1);
      expect((await db.night_people.toArray()).map(p => p.id)).toEqual(['pa']);
    });

    it('counts as synced when only friends’ lists fail', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const run = engine.runNow();
      (await nextRequest(PULL)).flush({ changes: { friend_links: [link()] }, cursor: 4, hasMore: false });
      (await nextRequest(LISTS)).flush({ error: 'no' }, { status: 500, statusText: 'x' });
      await settle();
      await run;
      await until(() => expect(engine.state()).toBe('synced'));
      expect(engine.lastError()).toBeNull();
    });

    it('stores a shared play, and removes it with its photos', async () => {
      const db = dbs.current();
      const play = { id: 's1', userId: 'B', updatedSeq: 4, deleted: false, createdAt: '', updatedAt: '', loggedBy: 'Bo', players: [], photos: [{ id: 'ph1' }, { id: 'ph2' }] };
      await db.photoBlobs.bulkPut(['ph1', 'ph2', 'own'].map(id => ({ id, blob: new Blob() })));
      const send = async (record: object) => {
        const run = engine.runNow();
        (await nextRequest(PULL)).flush({ changes: { shared_plays: [record] }, cursor: 4, hasMore: false });
        await settle();
        await run;
      };
      const blobs = async () => (await db.photoBlobs.toArray()).map(b => b.id).sort();
      await send(play);
      expect(await db.shared_plays.get('s1')).toMatchObject({ userId: 'B', loggedBy: 'Bo', notes: null });
      expect(await blobs()).toEqual(['own', 'ph1', 'ph2']);
      await send({ ...play, photos: [{ id: 'ph2' }] });
      expect(await blobs()).toEqual(['own', 'ph2']);
      await send({ id: 's1', userId: 'B', updatedSeq: 5, deleted: true, createdAt: '', updatedAt: '' });
      expect(await db.shared_plays.count()).toBe(0);
      expect(await blobs()).toEqual(['own']);
    });
  });

  it('goes to needs-login on a 401 and keeps local data and the outbox', async () => {
    await store.upsert('placeholder_games', placeholder('p1', 'One'));

    const run = engine.runNow();
    (await nextRequest(PUSH)).flush({ error: 'Unauthorized' }, { status: 401, statusText: 'Unauthorized' });
    await run;

    expect(auth.sessionExpired()).toBe(true);
    const db = dbs.current();
    expect(await db.outbox.count()).toBe(1);
    expect(await db.placeholder_games.get('p1')).toBeDefined();
    await until(() => expect(engine.state()).toBe('needs-login'));

    // No retry, and asking again doesn't sync until the user logs in.
    await vi.advanceTimersByTimeAsync(600000);
    await engine.runNow();
    await settle();
    http.expectNone(PUSH);
    http.expectNone(PULL);
  });

  it('does not sync while offline', async () => {
    window.dispatchEvent(new Event('offline'));
    await store.upsert('placeholder_games', placeholder('p1', 'One'));
    await engine.runNow();
    await settle();
    http.expectNone(PUSH);
    await until(() => expect(engine.state()).toBe('offline'));
    window.dispatchEvent(new Event('online'));
  });

  it('runs one sync at a time across callers', async () => {
    await store.upsert('placeholder_games', placeholder('p1', 'One'));

    let firstDone = false;
    let secondDone = false;
    const first = engine.runNow().then(() => (firstDone = true));
    const push = await nextRequest(PUSH);
    const second = engine.runNow().then(() => (secondDone = true));
    const third = engine.runNow();
    await settle();
    // Still one push outstanding, and no parallel run has started.
    http.expectNone(PUSH);
    http.expectNone(PULL);
    await until(() => expect(engine.state()).toBe('syncing'));

    allOk(push);
    (await nextRequest(PULL)).flush(emptyPage());
    await first;
    expect(secondDone).toBe(false);

    // The waiting callers share one more run afterwards.
    (await nextRequest(PULL)).flush(emptyPage());
    await Promise.all([second, third]);
    expect(firstDone && secondDone).toBe(true);
    await settle();
    http.expectNone(PULL);
    http.verify();
  });

  const rejectAll = (req: TestRequest) =>
    req.flush({
      results: req.request.body.mutations.map((m: { mutationId: string }) => ({
        mutationId: m.mutationId,
        status: 'rejected',
        reason: 'Nope',
      })),
    });

  it("restores the server's version after a rejected edit, even when the cursor is past it", async () => {
    const db = dbs.current();
    await db.meta.put({ key: 'cursor', value: 9 });
    await store.upsert('placeholder_games', placeholder('p1', 'Rejected edit'));

    const run = engine.runNow();
    rejectAll(await nextRequest(PUSH));
    const pull = await nextRequest(PULL);
    expect(pull.request.params.get('since')).toBe('0');
    pull.flush({ changes: { placeholder_games: [serverRecord('p1', 'Server name')] }, cursor: 9, hasMore: false });
    await run;

    expect((await db.placeholder_games.get('p1'))?.name).toBe('Server name');
    expect((await db.meta.get('cursor'))?.value).toBe(9);
    // The name is the rejected one, although the record is back to the server's version.
    expect((await db.meta.get('rejections'))?.value).toMatchObject([
      { message: 'A change to "Rejected edit" couldn\'t be saved: Nope' },
    ]);
  });

  it('removes a rejected new record from the device', async () => {
    const db = dbs.current();
    await store.upsert('placeholder_games', placeholder('p1', 'Never accepted'));

    const run = engine.runNow();
    rejectAll(await nextRequest(PUSH));
    (await nextRequest(PULL)).flush(emptyPage(9));
    await run;

    expect(await db.placeholder_games.get('p1')).toBeUndefined();
    expect(await db.outbox.count()).toBe(0);
  });

  it('keeps the local value of a rejected record that has a later pending edit', async () => {
    const db = dbs.current();
    await store.upsert('placeholder_games', placeholder('p1', 'Rejected edit'));

    const run = engine.runNow();
    const push = await nextRequest(PUSH);
    // The user edits p1 again while the first edit is being pushed.
    await store.upsert('placeholder_games', placeholder('p1', 'Later edit'));
    rejectAll(push);
    const laterPush = await nextRequest(PUSH);
    expect((await db.placeholder_games.get('p1'))?.name).toBe('Later edit');
    laterPush.error(new ProgressEvent('error'));
    await run;

    expect((await db.placeholder_games.get('p1'))?.name).toBe('Later edit');
    expect(await db.outbox.count()).toBe(1);
    expect((await db.meta.get('cursor'))?.value).toBe(0);
  });

  describe('with Web Locks', () => {
    const names: string[] = [];

    beforeEach(() => {
      names.length = 0;
      let tail: Promise<unknown> = Promise.resolve();
      const request = (name: string, callback: () => Promise<unknown>) => {
        names.push(name);
        const result = tail.then(callback);
        tail = result.catch(() => {});
        return result;
      };
      Object.defineProperty(navigator, 'locks', { configurable: true, value: { request } });
    });

    afterEach(() => {
      Reflect.deleteProperty(navigator, 'locks');
    });

    it('sends nothing until the bg-tracker-sync lock is granted', async () => {
      await store.upsert('placeholder_games', placeholder('p1', 'One'));
      let release!: () => void;
      const otherTab = navigator.locks.request('bg-tracker-sync', () => new Promise<void>(resolve => (release = resolve)));
      names.length = 0;

      const run = engine.runNow();
      await settle();
      expect(names).toEqual(['bg-tracker-sync']);
      http.expectNone(PUSH);
      http.expectNone(PULL);

      release();
      await otherTab;
      allOk(await nextRequest(PUSH));
      (await nextRequest(PULL)).flush(emptyPage());
      await run;
      expect(await dbs.current().outbox.count()).toBe(0);
    });

    it('releases the lock when a request never answers', async () => {
      const run = engine.runNow();
      await nextRequest(PULL);
      let free = false;
      const otherTab = navigator.locks.request('bg-tracker-sync', async () => void (free = true));
      await settle();
      expect(free).toBe(false);

      await vi.advanceTimersByTimeAsync(30_000);
      await until(() => expect(free).toBe(true));
      await Promise.all([run, otherTab]);
    });
  });
});
