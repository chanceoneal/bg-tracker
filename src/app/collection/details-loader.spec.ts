import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import Dexie from 'dexie';

import { AuthService } from '../services/auth.service';
import { DbService } from '../sync/db.service';
import { NetworkService } from '../sync/network.service';
import { DetailsLoader } from './details-loader';
import { ListName } from './collection.types';
import { loginAs, makeGame } from './testing';

@Component({ template: '' })
class Blank {}

const LOAD = '/api/games/load';
const DAY = 24 * 60 * 60 * 1000;
const realSetTimeout = globalThis.setTimeout;

describe('DetailsLoader', () => {
  let http: HttpTestingController;
  let dbs: DbService;
  let loader: DetailsLoader;
  let online: ReturnType<typeof signal<boolean>>;

  beforeEach(() => {
    localStorage.clear();
    online = signal(true);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: 'games', component: Blank }, { path: 'play', component: Blank }]),
        { provide: NetworkService, useValue: { online } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    dbs = TestBed.inject(DbService);
    loginAs('A');
    loader = TestBed.inject(DetailsLoader);
  });

  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    dbs.db()?.close();
    await Dexie.delete('bg-tracker-A');
    await Dexie.delete('bg-tracker-B');
  });

  async function tick(): Promise<void> {
    TestBed.tick();
    await vi.advanceTimersByTimeAsync(0);
    await new Promise(resolve => realSetTimeout(resolve, 0));
  }

  async function requests(rounds = 40): Promise<TestRequest[]> {
    for (let i = 0; i < rounds; i++) {
      const found = http.match(LOAD);
      if (found.length) return found;
      await tick();
    }
    return [];
  }

  /** The one request expected next. */
  async function next(): Promise<TestRequest> {
    const found = await requests();
    expect(found).toHaveLength(1);
    return found[0];
  }
  const ids = (request: TestRequest): number[] => request.request.body.ids;
  const answer = (request: TestRequest, known = ids(request)) =>
    request.flush({ games: known.map(id => makeGame(id, `Game ${id}`)) });
  const expectNone = async () => expect(await requests(20)).toEqual([]);

  const list = (bggIds: number[], name: ListName = 'owned') =>
    dbs.current().collection_entries.bulkAdd(
      bggIds.map(bggId => ({ id: `${bggId}-${name}`, bggId, name: `Game ${bggId}`, kind: 'base' as const, list: name, updatedAt: '' })),
    );
  const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

  it('loads the user’s own games before friends’, and counts only their own', async () => {
    await dbs.current().friend_entries.put({ id: 'f', friendId: 'B', bggId: 5, name: 'Theirs', kind: 'base', list: 'owned', updatedAt: '' });
    await list(range(10, 29));
    loader.start();
    const first = await next();
    expect(ids(first)).toEqual(range(10, 29));
    expect(loader.progress()).toEqual({ loaded: 0, total: 20 });
    answer(first);
    const second = await next();
    expect(ids(second)).toEqual([5]);
    answer(second);
    await expectNone();
  });

  it('loads missing games 20 at a time, one request after another', async () => {
    await list(range(1, 45));
    loader.start();
    const seen: number[] = [];
    for (const size of [20, 20, 5]) {
      const request = await next();
      expect(ids(request)).toHaveLength(size);
      await expectNone();
      expect(loader.progress()).toEqual({ loaded: seen.length, total: 45 });
      seen.push(...ids(request));
      answer(request);
    }
    expect(seen.sort((a, b) => a - b)).toEqual(range(1, 45));
    await expectNone();
    expect(loader.progress()).toBeNull();
    expect(await dbs.current().games.count()).toBe(45);
  });

  it('asks once for a game on two lists', async () => {
    await list([1]);
    await list([1], 'want_to_play');
    loader.start();
    const request = await next();
    expect(ids(request)).toEqual([1]);
    answer(request);
    await expectNone();
  });

  it('refreshes old copies after the missing ones, without showing progress', async () => {
    await list(range(1, 22));
    await dbs.current().games.bulkAdd([
      makeGame(21, 'Old', { cachedAt: Date.now() - 31 * DAY }),
      makeGame(22, 'Recent', { cachedAt: Date.now() - 29 * DAY }),
    ]);
    loader.start();
    const first = await next();
    expect(ids(first).sort((a, b) => a - b)).toEqual(range(1, 20));
    answer(first);
    const second = await next();
    expect(ids(second)).toEqual([21]);
    await expectNone();
    expect(loader.progress()).toBeNull();
    answer(second);
    await expectNone();
    expect((await dbs.current().games.get(21))!.name).toBe('Game 21');
  });

  it("doesn't ask again for a game the server left out", async () => {
    await list([1, 2]);
    loader.start();
    answer(await next(), [1]);
    await expectNone();
    expect(loader.progress()).toBeNull();
  });

  it.each([
    ['a failure', { status: 503, statusText: 'Busy' }],
    ['a rate limit', { status: 429, statusText: 'Too many' }],
  ])('waits a minute after %s, then continues', async (_label, response) => {
    await list([1]);
    loader.start();
    (await next()).flush({ error: 'x' }, response);
    await expectNone();
    await vi.advanceTimersByTimeAsync(59_000);
    await expectNone();
    await vi.advanceTimersByTimeAsync(1000);
    expect(ids(await next())).toEqual([1]);
  });

  it('waits a minute after a request without an answer', async () => {
    await list([1]);
    loader.start();
    const request = await next();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(request.cancelled).toBe(true);
    await expectNone();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(ids(await next())).toEqual([1]);
  });

  it('waits while offline or logged out, and continues after', async () => {
    online.set(false);
    await list([1]);
    loader.start();
    await expectNone();
    const auth = TestBed.inject(AuthService);
    auth.sessionExpired.set(true);
    online.set(true);
    await expectNone();
    auth.sessionExpired.set(false);
    expect(ids(await next())).toEqual([1]);
  });

  it('loads games that arrive by sync later', async () => {
    loader.start();
    await expectNone();
    await list([7]);
    expect(ids(await next())).toEqual([7]);
  });

  it("drops an answer for the previous user and loads the new user's games", async () => {
    await list([1]);
    loader.start();
    const old = await next();
    loginAs('B');
    await list([2]);
    // Dexie loses the first result of a live query when fake timers start it in the same tick as this answer.
    await tick();
    answer(old);
    const request = await next();
    expect(ids(request)).toEqual([2]);
    expect(await dbs.current().games.count()).toBe(0);
  });
});
