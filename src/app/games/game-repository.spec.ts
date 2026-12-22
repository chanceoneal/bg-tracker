import {
  Component,
  EnvironmentInjector,
  Injector,
  createEnvironmentInjector,
  runInInjectionContext,
  signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import Dexie from 'dexie';

import { AuthService } from '../services/auth.service';
import { DbService } from '../sync/db.service';
import { NetworkService } from '../sync/network.service';
import { SYNC_SCHEDULER } from '../sync/sync-store';
import { Game, SeenItem } from './game.types';
import { GameRepository } from './game-repository';
import { Placeholders } from './placeholders';

@Component({ template: '' })
class Blank {}

const DAY = 24 * 60 * 60 * 1000;

function makeGame(bggId: number, name: string, extra: Partial<Game> = {}): Game {
  return {
    bggId,
    kind: 'base',
    name,
    year: 2020,
    minPlayers: 2,
    maxPlayers: 4,
    bestPlayers: [3],
    minTime: 30,
    maxTime: 60,
    playingTime: 45,
    weight: 2.4,
    bggRating: 7.8,
    bggRatingsCount: 100,
    description: '',
    imageUrl: null,
    thumbnailUrl: null,
    fetchedAt: '2026-12-18T00:00:00Z',
    expansions: [],
    baseGames: [],
    ...extra,
  };
}

describe('GameRepository', () => {
  let repo: GameRepository;
  let dbs: DbService;
  let http: HttpTestingController;
  let injector: Injector;
  let online: ReturnType<typeof signal<boolean>>;

  beforeEach(() => {
    localStorage.clear();
    online = signal(true);
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: 'games', component: Blank }, { path: 'play', component: Blank }, { path: 'login', component: Blank }]),
        { provide: SYNC_SCHEDULER, useValue: { schedule: () => {} } },
        { provide: NetworkService, useValue: { online } },
      ],
    });
    const auth = TestBed.inject(AuthService);
    dbs = TestBed.inject(DbService);
    http = TestBed.inject(HttpTestingController);
    auth.login({ email: 'A@b.co', password: 'hunter22' });
    http.expectOne('/api/auth/login').flush({ token: 't', user: { id: 'A', email: 'A@b.co', username: 'A' } });
    TestBed.tick();
    repo = TestBed.inject(GameRepository);
    injector = TestBed.inject(Injector);
  });

  afterEach(async () => {
    dbs.db()?.close();
    await Dexie.delete('bg-tracker-A');
    await Dexie.delete('bg-tracker-B');
  });

  const settle = async (check: () => void) =>
    vi.waitFor(() => {
      TestBed.tick();
      check();
    });

  const inContext = <T>(fn: () => T): T => runInInjectionContext(injector, fn);

  it('saves search results so they open offline', async () => {
    const pending = repo.search('cat');
    const req = http.expectOne(r => r.url === '/api/games/search' && r.params.get('q') === 'cat');
    req.flush({ base: [makeGame(1, 'Catan')], expansions: [makeGame(2, 'Catan Seafarers', { kind: 'expansion' })] });
    const result = await pending;
    expect(result.base).toHaveLength(1);
    expect(result.expansions).toHaveLength(1);

    const saved = await dbs.current().games.get(1);
    expect(saved?.name).toBe('Catan');
    expect(Math.abs((saved?.cachedAt ?? 0) - Date.now())).toBeLessThan(5000);
    expect((await dbs.current().games.get(2))?.kind).toBe('expansion');

    online.set(false);
    const game = inContext(() => repo.game(1));
    await settle(() => expect(game()?.name).toBe('Catan'));
  });

  it('does not write search results into a database that is no longer current', async () => {
    const pending = repo.search('cat');
    const oldDb = dbs.current();
    const write = vi.spyOn(oldDb.games, 'bulkPut');
    TestBed.inject(AuthService).logout();
    TestBed.tick();
    http.expectOne(r => r.url === '/api/games/search').flush({ base: [makeGame(1, 'Catan')], expansions: [] });
    const result = await pending;
    expect(result.base).toHaveLength(1);
    expect(write).not.toHaveBeenCalled();
    expect(oldDb.isOpen()).toBe(false);
  });

  it('shows the saved copy at once and refreshes it when older than a day and online', async () => {
    await dbs.current().games.put({ ...makeGame(5, 'Old name'), cachedAt: Date.now() - 2 * DAY });
    const game = inContext(() => repo.game(5));
    expect(game()).toBeUndefined();
    await settle(() => expect(game()?.name).toBe('Old name'));

    await settle(() => http.expectOne('/api/games/5').flush({ game: makeGame(5, 'New name') }));
    await settle(() => expect(game()?.name).toBe('New name'));
    expect(Date.now() - (game()?.cachedAt ?? 0)).toBeLessThan(5000);
  });

  it('does not fetch a fresh copy', async () => {
    await dbs.current().games.put({ ...makeGame(6, 'Fresh'), cachedAt: Date.now() - 1000 });
    const game = inContext(() => repo.game(6));
    await settle(() => expect(game()?.name).toBe('Fresh'));
    await new Promise(r => setTimeout(r, 20));
    TestBed.tick();
    http.expectNone('/api/games/6');
  });

  it('keeps the old copy when the refresh fails', async () => {
    await dbs.current().games.put({ ...makeGame(5, 'Old name'), cachedAt: Date.now() - 2 * DAY });
    const game = inContext(() => repo.game(5));
    await settle(() => http.expectOne('/api/games/5').flush('no', { status: 500, statusText: 'x' }));
    await new Promise(r => setTimeout(r, 20));
    TestBed.tick();
    expect(game()?.name).toBe('Old name');
  });

  it('fetches a game never seen when online, undefined until it arrives', async () => {
    const game = inContext(() => repo.game(7));
    await settle(() => http.expectOne('/api/games/7').flush({ game: makeGame(7, 'Fetched') }));
    expect(game()).toBeUndefined();
    await settle(() => expect(game()?.name).toBe('Fetched'));
  });

  it('does not fetch when offline and returns null for a game never seen', async () => {
    online.set(false);
    const game = inContext(() => repo.game(8));
    await settle(() => expect(game()).toBeNull());
    http.expectNone('/api/games/8');
  });

  it('returns null when the first fetch fails, and fetches when the app comes online', async () => {
    const game = inContext(() => repo.game(9));
    await settle(() => http.expectOne('/api/games/9').flush('x', { status: 0, statusText: '' }));
    await settle(() => expect(game()).toBeNull());

    online.set(false);
    TestBed.tick();
    online.set(true);
    await settle(() => http.expectOne('/api/games/9').flush({ game: makeGame(9, 'Back') }));
    await settle(() => expect(game()?.name).toBe('Back'));
  });

  it('fetches when the app comes online while the value is null', async () => {
    online.set(false);
    const game = inContext(() => repo.game(10));
    await settle(() => expect(game()).toBeNull());
    online.set(true);
    await settle(() => http.expectOne('/api/games/10').flush({ game: makeGame(10, 'Late') }));
    await settle(() => expect(game()?.name).toBe('Late'));
  });

  it('fetches again on retry after a failed fetch, undefined meanwhile', async () => {
    const game = inContext(() => repo.game(13));
    await settle(() => http.expectOne('/api/games/13').flush('x', { status: 503, statusText: 'x' }));
    await settle(() => expect(game()).toBeNull());

    game.retry();
    expect(game()).toBeUndefined();
    await settle(() => http.expectOne('/api/games/13').flush({ game: makeGame(13, 'Second try') }));
    await settle(() => expect(game()?.name).toBe('Second try'));
  });

  describe('when a fetch gets no answer', () => {
    beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }));
    afterEach(() => vi.useRealTimers());

    const request = async (id: number) => {
      let req!: ReturnType<HttpTestingController['expectOne']>;
      await settle(() => (req = http.expectOne(`/api/games/${id}`)));
      return req;
    };

    it('counts as failed after 15 seconds, and still uses a late answer', async () => {
      const game = inContext(() => repo.game(14));
      const req = await request(14);
      await vi.advanceTimersByTimeAsync(14_900);
      expect(game()).toBeUndefined();
      await vi.advanceTimersByTimeAsync(100);
      expect(game()).toBeNull();
      req.flush({ game: makeGame(14, 'Late') });
      await settle(() => expect(game()?.name).toBe('Late'));
    });

    it('can be retried, and the first request failing later does not end the second', async () => {
      const game = inContext(() => repo.game(15));
      const first = await request(15);
      await vi.advanceTimersByTimeAsync(15_000);
      game.retry();
      const second = await request(15);
      first.flush('x', { status: 504, statusText: 'x' });
      await vi.advanceTimersByTimeAsync(1000);
      expect(game()).toBeUndefined();
      second.flush({ game: makeGame(15, 'Second') });
      await settle(() => expect(game()?.name).toBe('Second'));
    });

    it('keeps showing a stale copy until the late answer', async () => {
      await dbs.current().games.put({ ...makeGame(16, 'Stale'), cachedAt: Date.now() - 2 * DAY });
      const game = inContext(() => repo.game(16));
      const req = await request(16);
      await vi.advanceTimersByTimeAsync(20_000);
      TestBed.tick();
      expect(game()?.name).toBe('Stale');
      req.flush({ game: makeGame(16, 'Fresh') });
      await settle(() => expect(game()?.name).toBe('Fresh'));
    });

    it('fetches at once after a reconnect, without waiting for the old request', async () => {
      const game = inContext(() => repo.game(17));
      await request(17);
      online.set(false);
      await settle(() => expect(game()).toBeNull());
      online.set(true);
      (await request(17)).flush({ game: makeGame(17, 'Reconnected') });
      await settle(() => expect(game()?.name).toBe('Reconnected'));
    });

    it('saves a late answer after the page is gone', async () => {
      const page = createEnvironmentInjector([], TestBed.inject(EnvironmentInjector));
      runInInjectionContext(page, () => repo.game(18));
      const req = await request(18);
      page.destroy();
      await vi.advanceTimersByTimeAsync(20_000);
      req.flush({ game: makeGame(18, 'Saved') });
      await vi.waitFor(async () => expect((await dbs.current().games.get(18))?.name).toBe('Saved'));
    });
  });

  it('returns null when a fetched game cannot be stored', async () => {
    vi.spyOn(dbs.current().games, 'bulkPut').mockRejectedValue(new Error('quota'));
    const game = inContext(() => repo.game(11));
    await settle(() => http.expectOne('/api/games/11').flush({ game: makeGame(11, 'Unstorable') }));
    await settle(() => expect(game()).toBeNull());
  });

  it('still returns search results when they cannot be stored', async () => {
    vi.spyOn(dbs.current().games, 'bulkPut').mockRejectedValue(new Error('quota'));
    const pending = repo.search('cat');
    http.expectOne(r => r.url === '/api/games/search').flush({ base: [makeGame(1, 'Catan')], expansions: [] });
    expect((await pending).base).toHaveLength(1);
  });

  it('fetches for the new user when the user switches mid-request', async () => {
    const game = inContext(() => repo.game(12));
    let first!: ReturnType<HttpTestingController['expectOne']>;
    await settle(() => (first = http.expectOne('/api/games/12')));
    const auth = TestBed.inject(AuthService);
    auth.logout();
    TestBed.tick();
    auth.login({ email: 'B@b.co', password: 'hunter22' });
    http.expectOne('/api/auth/login').flush({ token: 't2', user: { id: 'B', email: 'B@b.co', username: 'B' } });
    TestBed.tick();
    let second!: ReturnType<HttpTestingController['expectOne']>;
    await settle(() => (second = http.expectOne('/api/games/12')));
    second.flush({ game: makeGame(12, 'For B') });
    await settle(() => expect(game()?.name).toBe('For B'));
    first.flush({ game: makeGame(12, 'For A') });
    await new Promise(r => setTimeout(r, 20));
    TestBed.tick();
    expect(game()?.name).toBe('For B');
  });

  it('records views, newest viewedAt per game', async () => {
    await repo.recordView(3);
    const first = (await dbs.current().recentGames.get(3))!.viewedAt;
    await new Promise(r => setTimeout(r, 5));
    await repo.recordView(3);
    expect(await dbs.current().recentGames.count()).toBe(1);
    expect((await dbs.current().recentGames.get(3))!.viewedAt).toBeGreaterThan(first);
  });

  describe('seenBefore', () => {
    const query = signal('');
    let placeholders: Placeholders;
    const names = (items: SeenItem[] | undefined) =>
      items?.map(i => (i.kind === 'game' ? i.game.name : i.placeholder.name));

    beforeEach(() => {
      query.set('');
      placeholders = TestBed.inject(Placeholders);
    });

    it('ranks by most recent, matching the query, at most 10, unmatched placeholders only', async () => {
      const db = dbs.current();
      for (let i = 1; i <= 12; i++) {
        await db.games.put({ ...makeGame(i, `Game ${i}`), cachedAt: 0 });
        await db.recentGames.put({ bggId: i, viewedAt: 1000 + i * 10 });
      }
      await db.games.put({ ...makeGame(50, 'Wingspan'), cachedAt: 0 });
      await db.recentGames.put({ bggId: 50, viewedAt: 500 });
      await db.games.put({ ...makeGame(51, 'Never viewed'), cachedAt: 0 });
      await db.placeholder_games.bulkPut([
        { id: 'p1', name: 'Game placeholder', matchedBggId: null, updatedAt: new Date(1065).toISOString() },
        { id: 'p2', name: 'Game matched', matchedBggId: 3, updatedAt: new Date(5000).toISOString() },
      ]);

      const seen = inContext(() => repo.seenBefore(query));
      await settle(() => expect(seen()?.length).toBe(10));
      // Below 2 characters: the 10 most recent, no filter.
      const labels = names(seen());
      expect(labels).toEqual([
        'Game 12', 'Game 11', 'Game 10', 'Game 9', 'Game 8', 'Game 7', 'Game placeholder', 'Game 6', 'Game 5', 'Game 4',
      ]);
      expect(labels).not.toContain('Game matched');
      expect(labels).not.toContain('Never viewed');

      query.set('wing');
      await settle(() => expect(names(seen())).toEqual(['Wingspan']));
      query.set('PLACEHOLDER');
      await settle(() => expect(names(seen())).toEqual(['Game placeholder']));
      query.set('zzz');
      await settle(() => expect(seen()).toEqual([]));
    });

    it('is undefined until the first read finishes', async () => {
      const seen = inContext(() => repo.seenBefore(query));
      expect(seen()).toBeUndefined();
      await settle(() => expect(seen()).toEqual([]));
    });

    describe('with stored games included', () => {
      const includeStored = signal(true);

      beforeEach(async () => {
        includeStored.set(true);
        const db = dbs.current();
        await db.games.bulkPut([
          { ...makeGame(1, 'Catan'), cachedAt: 0 },
          { ...makeGame(2, 'catan: Seafarers'), cachedAt: 0 },
          { ...makeGame(3, 'Catan: Cities'), cachedAt: 0 },
          { ...makeGame(4, 'Azul'), cachedAt: 0 },
          { ...makeGame(5, 'New Catan'), cachedAt: 0 },
        ]);
        await db.recentGames.put({ bggId: 5, viewedAt: 1000 });
        await db.placeholder_games.put({
          id: 'p1', name: 'Catan homebrew', matchedBggId: null, updatedAt: new Date(500).toISOString(),
        });
      });

      it('lists games never opened after the rest, by name, without repeating opened ones', async () => {
        query.set('catan');
        const seen = inContext(() => repo.seenBefore(query, includeStored));
        await settle(() =>
          expect(names(seen())).toEqual(['New Catan', 'Catan homebrew', 'Catan', 'Catan: Cities', 'catan: Seafarers']),
        );
        includeStored.set(false);
        await settle(() => expect(names(seen())).toEqual(['New Catan', 'Catan homebrew']));
      });

      it('leaves them out under 2 characters', async () => {
        query.set('c');
        const seen = inContext(() => repo.seenBefore(query, includeStored));
        await settle(() => expect(names(seen())).toEqual(['New Catan', 'Catan homebrew']));
      });

      it('keeps the limit of 10 in total', async () => {
        await dbs.current().games.bulkPut(
          Array.from({ length: 15 }, (_, i) => ({ ...makeGame(100 + i, `Catan ${i}`), cachedAt: 0 })),
        );
        query.set('catan');
        const seen = inContext(() => repo.seenBefore(query, includeStored));
        await settle(() => expect(seen()).toHaveLength(10));
        expect(names(seen())!.slice(0, 2)).toEqual(['New Catan', 'Catan homebrew']);
      });

      it('never reports an empty list while the stored games are still being read', async () => {
        query.set('azul');
        includeStored.set(false);
        const seen = inContext(() => repo.seenBefore(query, includeStored));
        await settle(() => expect(seen()).toEqual([]));
        includeStored.set(true);
        TestBed.tick();
        expect(seen()).toBeUndefined();
        await settle(() => expect(names(seen())).toEqual(['Azul']));
      });
    });

    it('updates when a placeholder is created', async () => {
      const seen = inContext(() => repo.seenBefore(query));
      await settle(() => expect(seen()).toEqual([]));
      await placeholders.create('Homebrew');
      await settle(() => expect(seen()).toHaveLength(1));
    });
  });

  it('loads several games in one request, saves them and returns the IDs received', async () => {
    const loading = repo.load([1, 2]);
    const request = http.expectOne('/api/games/load');
    expect(request.request.body).toEqual({ ids: [1, 2] });
    request.flush({ games: [makeGame(1, 'One')] });
    expect(await loading).toEqual([1]);
    const copy = await dbs.current().games.get(1);
    expect(copy?.name).toBe('One');
    expect(Date.now() - copy!.cachedAt).toBeLessThan(5000);
  });

  it('fails to load when the games cannot be saved', async () => {
    const loading = repo.load([1]);
    dbs.current().close();
    http.expectOne('/api/games/load').flush({ games: [makeGame(1, 'One')] });
    await expect(loading).rejects.toThrow("The games couldn't be saved");
  });
});
