import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import Dexie from 'dexie';

import { answerNights } from '../../testing/nights';
import { fakeToken } from '../../testing/tokens';
import { authInterceptor } from '../services/auth.interceptor';
import { AuthService } from '../services/auth.service';
import { DbService } from './db.service';
import { SyncEngine } from './sync-engine';
import { SyncStore } from './sync-store';
import { LogoutService } from './logout.service';

@Component({ template: '' })
class Blank {}

const realSetTimeout = globalThis.setTimeout;
const PULL = '/api/sync/pull';
const PUSH = '/api/sync/push';
const EMPTY_PAGE = { changes: {}, cursor: 0, hasMore: false };

describe('SyncEngine triggers', () => {
  let http: HttpTestingController;
  let engine: SyncEngine;
  let auth: AuthService;
  let persist: ReturnType<typeof vi.fn>;
  let rejections: unknown[];
  const onRejection = (event: PromiseRejectionEvent) => rejections.push(event.reason);

  function storeLogin(userId: string, expOffset = 3600) {
    localStorage.setItem('token', fakeToken(Math.floor(Date.now() / 1000) + expOffset, { userId }));
    localStorage.setItem('user', JSON.stringify({ id: userId, email: `${userId}@b.co`, username: userId }));
  }

  beforeEach(() => {
    rejections = [];
    window.addEventListener('unhandledrejection', onRejection);
    localStorage.clear();
    storeLogin('A');
    persist = vi.fn().mockResolvedValue(true);
    Object.defineProperty(navigator, 'storage', { value: { persist }, configurable: true });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([authInterceptor, answerNights])),
        provideHttpClientTesting(),
        provideRouter([
          { path: 'games', component: Blank }, { path: 'play', component: Blank },
          { path: 'login', component: Blank },
        ]),
      ],
    });
    http = TestBed.inject(HttpTestingController);
    engine = TestBed.inject(SyncEngine);
    auth = TestBed.inject(AuthService);
  });

  afterEach(async () => {
    window.removeEventListener('unhandledrejection', onRejection);
    engine.stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
    TestBed.inject(DbService).db()?.close();
    await Dexie.delete('bg-tracker-A');
    await Dexie.delete('bg-tracker-B');
    Reflect.deleteProperty(navigator, 'storage');
    localStorage.clear();
  });

  async function tick(): Promise<void> {
    TestBed.tick();
    await vi.advanceTimersByTimeAsync(0);
    await new Promise(resolve => realSetTimeout(resolve, 0));
  }

  async function pullRequests(rounds = 30): Promise<TestRequest[]> {
    for (let i = 0; i < rounds; i++) {
      const found = http.match(r => r.url === PULL);
      if (found.length) return found;
      await tick();
    }
    return [];
  }

  /** Answers the next pull, the signal that a run happened and finished. */
  async function expectRun(): Promise<void> {
    const found = await pullRequests();
    expect(found).toHaveLength(1);
    found[0].flush(EMPTY_PAGE);
    await tick();
  }

  async function expectNoRun(): Promise<void> {
    expect(await pullRequests(15)).toEqual([]);
  }

  it('syncs on start after login, on online, on becoming visible, and every 5 minutes', async () => {
    engine.start();
    await expectRun();

    window.dispatchEvent(new Event('online'));
    await expectRun();

    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    await expectNoRun();
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    await expectRun();
    Reflect.deleteProperty(document, 'visibilityState');

    await vi.advanceTimersByTimeAsync(299_000);
    await expectNoRun();
    await vi.advanceTimersByTimeAsync(1_000);
    await expectRun();
  });

  it('asks for persistent storage after login', async () => {
    engine.start();
    await expectRun();
    expect(persist).toHaveBeenCalled();
  });

  it('does not sync at start while logged out or with an expired session', async () => {
    localStorage.clear();
    TestBed.resetTestingModule();
    storeLogin('A', -10);
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([{ path: 'login', component: Blank }])],
    });
    http = TestBed.inject(HttpTestingController);
    engine = TestBed.inject(SyncEngine);
    engine.start();
    await expectNoRun();
    expect(persist).not.toHaveBeenCalled();
  });

  it('resumes when the same user logs back in after the session expired', async () => {
    engine.start();
    await expectRun();

    auth.markSessionExpired();
    await tick();
    expect(engine.state()).toBe('needs-login');
    await expectNoRun();

    auth.login({ email: 'A@b.co', password: 'hunter22' });
    http
      .expectOne('/api/auth/login')
      .flush({ token: fakeToken(Math.floor(Date.now() / 1000) + 3600, { userId: 'A' }), user: { id: 'A', email: 'A@b.co', username: 'A' } });
    await expectRun();
  });

  it('syncs again after stop() and a new login, with a fresh 5 s backoff', async () => {
    engine.start();
    await expectRun();

    /** Fails one run with a server error; the next retry is scheduled by the engine. */
    const failOnce = async () => {
      const [pull] = await pullRequests();
      pull.flush('boom', { status: 500, statusText: 'Server Error' });
      await tick();
    };
    window.dispatchEvent(new Event('online'));
    await failOnce();
    await vi.advanceTimersByTimeAsync(5000);
    await failOnce();
    // The backoff is now 15 s.

    engine.stop();
    await TestBed.inject(DbService).deleteCurrent();
    auth.logout();
    await tick();
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(600_000);
    await expectNoRun();

    storeLogin('B');
    auth.user.set({ id: 'B', email: 'B@b.co', username: 'B' });
    await expectRun();

    window.dispatchEvent(new Event('online'));
    await failOnce();
    await vi.advanceTimersByTimeAsync(4999);
    await expectNoRun();
    await vi.advanceTimersByTimeAsync(1);
    await expectRun();
  });

  it('a run in flight at logout writes nothing, recreates nothing and rejects nothing', async () => {
    const store = TestBed.inject(SyncStore);
    engine.start();
    await expectRun();
    await store.upsert('placeholder_games', { id: 'p1', name: 'One', matchedBggId: null });

    const run = engine.runNow();
    const [push] = await (async () => {
      for (let i = 0; i < 100; i++) {
        const found = http.match(r => r.url === PUSH);
        if (found.length) return found;
        await tick();
      }
      throw new Error('no push');
    })();

    engine.stop();
    await TestBed.inject(DbService).deleteCurrent();
    auth.logout();
    push.flush({
      results: push.request.body.mutations.map((m: { mutationId: string }) => ({ mutationId: m.mutationId, status: 'ok' })),
    });
    await run;
    await tick();
    await tick();

    expect(await Dexie.exists('bg-tracker-A')).toBe(false);
    expect(http.match(r => r.url === PULL)).toEqual([]);
    expect(rejections).toEqual([]);
    await vi.advanceTimersByTimeAsync(600_000);
    expect(http.match(() => true)).toEqual([]);
  });

  it('a failure from a run abandoned at logout does not schedule a retry for the next login', async () => {
    const store = TestBed.inject(SyncStore);
    engine.start();
    await expectRun();
    await store.upsert('placeholder_games', { id: 'p1', name: 'One', matchedBggId: null });
    const run = engine.runNow();
    let push: TestRequest | undefined;
    for (let i = 0; i < 100 && !push; i++) {
      [push] = http.match(r => r.url === PUSH);
      if (!push) await tick();
    }

    engine.stop();
    await TestBed.inject(DbService).deleteCurrent();
    auth.logout();
    push!.flush('boom', { status: 500, statusText: 'Server Error' });
    await run;
    await tick();
    storeLogin('B');
    auth.user.set({ id: 'B', email: 'B@b.co', username: 'B' });
    await expectRun();
    await vi.advanceTimersByTimeAsync(5000);
    await expectNoRun();
    expect(rejections).toEqual([]);
  });

  async function nextPush(): Promise<TestRequest> {
    for (let i = 0; i < 100; i++) {
      const [found] = http.match(r => r.url === PUSH);
      if (found) return found;
      await tick();
    }
    throw new Error('no push');
  }

  function switchTo(userId: string): string {
    const token = fakeToken(Math.floor(Date.now() / 1000) + 7200, { userId });
    localStorage.setItem('token', token);
    return token;
  }

  it('does not abandon the engine when a run waiting for the lock is cut off by logout', async () => {
    let grant: () => void = () => {};
    let held = false;
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: {
        request: async (_name: string, cb: () => Promise<void>) => {
          if (held) await new Promise<void>(resolve => (grant = resolve));
          return cb();
        },
      },
    });
    try {
      engine.start();
      await expectRun();
      // Let the first run finish, so `waiting` is the run that waits for the lock.
      for (let i = 0; i < 10; i++) await tick();
      held = true;
      const waiting = engine.runNow();
      await tick();
      engine.stop();
      await TestBed.inject(DbService).deleteCurrent();
      auth.logout();
      await tick();
      storeLogin('B');
      auth.user.set({ id: 'B', email: 'B@b.co', username: 'B' });
      await tick();
      held = false;
      grant();
      await waiting;
      await tick();
      await expectRun();
      window.dispatchEvent(new Event('online'));
      await expectRun();
      expect(rejections).toEqual([]);
    } finally {
      Reflect.deleteProperty(navigator, 'locks');
    }
  });

  it('a 401 for the abandoned user does not expire the user switched to', async () => {
    const store = TestBed.inject(SyncStore);
    engine.start();
    await expectRun();
    await store.upsert('placeholder_games', { id: 'p1', name: 'One', matchedBggId: null });
    void engine.runNow();
    const push = await nextPush();
    switchTo('B');
    auth.user.set({ id: 'B', email: 'B@b.co', username: 'B' });
    await tick();
    push.flush('no', { status: 401, statusText: 'Unauthorized' });
    await tick();
    await tick();
    expect(auth.sessionExpired()).toBe(false);
    await expectRun();
  });

  it('does not push the old user\'s changes when another tab replaced the token', async () => {
    await expectStartedWithPending();
    const bToken = switchTo('B');
    document.dispatchEvent(new Event('visibilitychange'));
    await expectNoPushWith(bToken);
    expect(await TestBed.inject(DbService).current().outbox.count()).toBe(1);
  });

  it('does not sync for the wrong user in the window between the token and user writes', async () => {
    await expectStartedWithPending();
    const bToken = switchTo('B');
    // New token, old user: the other tab has not written 'user' yet.
    window.dispatchEvent(new StorageEvent('storage', { key: 'token' }));
    await tick();
    // A run attempted inside the gap (a reconnect, then the write's own timer) must not send anything.
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(2000);
    await expectNoPushWith(bToken);
    expect(await TestBed.inject(DbService).current().outbox.count()).toBe(1);
  });

  it('after another tab logs in as B, this tab syncs as B in B\'s database', async () => {
    await expectStartedWithPending();
    switchTo('B');
    localStorage.setItem('user', JSON.stringify({ id: 'B', email: 'B@b.co', username: 'B' }));
    window.dispatchEvent(new StorageEvent('storage', { key: 'user' }));
    await tick();
    expect(auth.user()?.id).toBe('B');
    await expectRun();
    expect(await Dexie.exists('bg-tracker-A')).toBe(true);
  });

  it('does not send batch two with the new token when the first response lands after the switch', async () => {
    const store = TestBed.inject(SyncStore);
    engine.start();
    await expectRun();
    for (let i = 0; i < 101; i++) await store.upsert('placeholder_games', { id: `p${i}`, name: 'A', matchedBggId: null });
    void engine.runNow();
    const push = await nextPush();
    const bToken = switchTo('B');
    auth.user.set({ id: 'B', email: 'B@b.co', username: 'B' });
    push.flush({
      results: push.request.body.mutations.map((m: { mutationId: string }) => ({ mutationId: m.mutationId, status: 'ok' })),
    });
    for (let i = 0; i < 20; i++) {
      await new Promise(resolve => realSetTimeout(resolve, 0));
      for (const p of http.match(r => r.url === PUSH)) {
        expect(p.request.headers.get('Authorization')).not.toBe(`Bearer ${bToken}`);
      }
    }
    // The old user's outbox keeps the changes it never got an answer for.
    expect(await Dexie.exists('bg-tracker-A')).toBe(true);
  });

  it('a failure that outlasts a user switch schedules no retry for the new user', async () => {
    engine.start();
    await expectRun();
    for (let i = 0; i < 10; i++) await tick(); // let the first run finish
    const dbs = TestBed.inject(DbService);
    let release: () => void = () => {};
    const gate = new Promise<void>(resolve => (release = resolve));
    const meta = dbs.current().meta;
    const put = meta.put.bind(meta);
    vi.spyOn(meta, 'put').mockImplementation(((...args: Parameters<typeof put>) =>
      gate.then(() => put(...args))) as typeof meta.put);
    const run = engine.runNow();
    const [pull] = await pullRequests();
    pull.flush('boom', { status: 500, statusText: 'Server Error' });
    await tick();

    switchTo('B');
    auth.user.set({ id: 'B', email: 'B@b.co', username: 'B' });
    await tick();
    release();
    await run.catch(() => {});
    await expectRun();
    await tick();
    await vi.advanceTimersByTimeAsync(5000);
    await expectNoRun();
  });

  it('abandons a run when the user changes and changes back, even though the token matches again', async () => {
    const store = TestBed.inject(SyncStore);
    engine.start();
    await expectRun();
    await store.upsert('placeholder_games', { id: 'p1', name: 'One', matchedBggId: null });
    void engine.runNow();
    const push = await nextPush();

    switchTo('B');
    auth.user.set({ id: 'B', email: 'B@b.co', username: 'B' });
    await tick();
    switchTo('A');
    auth.user.set({ id: 'A', email: 'A@b.co', username: 'A' });
    await tick();
    push.flush('boom', { status: 500, statusText: 'Server Error' });
    await tick();
    // The change is still in A's outbox, so the run for the new login pushes it before pulling.
    const second = await nextPush();
    second.flush({
      results: second.request.body.mutations.map((m: { mutationId: string }) => ({ mutationId: m.mutationId, status: 'ok' })),
    });
    await expectRun();
    await vi.advanceTimersByTimeAsync(5000);
    await expectNoRun();
  });

  async function expectStartedWithPending(): Promise<void> {
    engine.start();
    await expectRun();
    await TestBed.inject(SyncStore).upsert('placeholder_games', { id: 'p1', name: 'A secret', matchedBggId: null });
  }

  async function expectNoPushWith(token: string): Promise<void> {
    for (let i = 0; i < 20; i++) {
      for (const p of http.match(r => r.url === PUSH)) {
        expect(p.request.headers.get('Authorization')).not.toBe(`Bearer ${token}`);
      }
      await tick();
    }
  }
});
