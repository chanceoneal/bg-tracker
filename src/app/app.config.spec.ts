import { TestBed } from '@angular/core/testing';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import Dexie from 'dexie';

import { fakeToken } from '../testing/tokens';
import { appConfig } from './app.config';
import { DbService } from './sync/db.service';
import { SyncEngine } from './sync/sync-engine';
import { SyncStore } from './sync/sync-store';

const realSetTimeout = globalThis.setTimeout;
const PUSH = '/api/sync/push';

describe('appConfig sync wiring', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('token', fakeToken(Math.floor(Date.now() / 1000) + 3600, { userId: 'A' }));
    localStorage.setItem('user', JSON.stringify({ id: 'A', email: 'A@b.co', username: 'A' }));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    TestBed.configureTestingModule({ providers: [...appConfig.providers, provideHttpClientTesting()] });
  });

  afterEach(async () => {
    vi.useRealTimers();
    TestBed.inject(DbService).db()?.close();
    await Dexie.delete('bg-tracker-A');
    localStorage.clear();
  });

  /** Runs due-now timers and real macrotasks until a push goes out, or gives up. */
  async function findPush(rounds: number): Promise<TestRequest | undefined> {
    for (let i = 0; i < rounds; i++) {
      const [found] = TestBed.inject(HttpTestingController).match(PUSH);
      if (found) return found;
      await vi.advanceTimersByTimeAsync(0);
      await new Promise(resolve => realSetTimeout(resolve, 0));
    }
    return undefined;
  }

  async function settleStartupRun(): Promise<void> {
    const http = TestBed.inject(HttpTestingController);
    for (let i = 0; i < 100; i++) {
      const [pull] = http.match(req => req.url === '/api/sync/pull');
      if (pull) {
        pull.flush({ changes: {}, cursor: 0, hasMore: false });
      }
      const [nights] = http.match('/api/nights');
      if (nights) {
        nights.flush({ nights: [] });
        break;
      }
      TestBed.tick();
      await vi.advanceTimersByTimeAsync(0);
      await new Promise(resolve => realSetTimeout(resolve, 0));
    }
    for (let i = 0; i < 20; i++) {
      TestBed.tick();
      await vi.advanceTimersByTimeAsync(0);
      await new Promise(resolve => realSetTimeout(resolve, 0));
    }
  }

  for (const [label, order] of [
    ['store first', [SyncStore, SyncEngine]],
    ['engine first', [SyncEngine, SyncStore]],
  ] as const) {
    it(`pushes a write after two seconds (${label})`, async () => {
      for (const token of order) TestBed.inject<unknown>(token);
      const store = TestBed.inject(SyncStore);
      // The app initializer starts a sync at login; let it finish so it can't swallow the write's push.
      await settleStartupRun();
      await store.upsert('placeholder_games', { id: 'p1', name: 'One', matchedBggId: null });

      await vi.advanceTimersByTimeAsync(1999);
      expect(await findPush(20)).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      const push = await findPush(200);
      expect(push?.request.body.mutations).toHaveLength(1);
      expect(push?.request.body.mutations[0].record.id).toBe('p1');
    });
  }
});
