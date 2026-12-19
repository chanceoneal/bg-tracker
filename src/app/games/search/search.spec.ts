import { Location } from '@angular/common';
import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, Signal, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import Dexie from 'dexie';

import { fakeToken } from '../../../testing/tokens';
import { DbService } from '../../sync/db.service';
import { NetworkService } from '../../sync/network.service';
import { GameRepository } from '../game-repository';
import { Game, PlaceholderGame, SeenItem } from '../game.types';
import { SearchResult } from '../games-api';
import { Placeholders } from '../placeholders';
import { SearchComponent } from './search';

@Component({ template: '' })
class Blank {}

const OFFLINE_TEXT = 'Searching BoardGameGeek needs a connection';

function makeGame(bggId: number, name: string, extra: Partial<Game> = {}): Game {
  return {
    bggId, kind: 'base', name, year: 2021, minPlayers: null, maxPlayers: null, bestPlayers: [], minTime: null,
    maxTime: null, playingTime: null, weight: null, bggRating: null, bggRatingsCount: null, description: '',
    imageUrl: null, thumbnailUrl: null, fetchedAt: '2026-12-18T00:00:00Z', expansions: [], baseGames: [], ...extra,
  };
}

const CASCADIA = makeGame(1, 'Cascadia', { thumbnailUrl: '/img/bgg/cascadia.jpg' });
const LANDMARKS = makeGame(2, 'Cascadia: Landmarks', {
  kind: 'expansion',
  year: 2022,
  baseGames: [{ bggId: 1, name: 'Cascadia' }],
});
const RESULT: SearchResult = { base: [CASCADIA], expansions: [LANDMARKS] };

function placeholder(name: string): PlaceholderGame {
  return { id: 'p1', name, matchedBggId: null, updatedAt: '2026-12-18T00:00:00Z' };
}

type Call = { q: string; resolve(result: SearchResult): void; reject(error: unknown): void };

describe('SearchComponent', () => {
  let online: ReturnType<typeof signal<boolean>>;
  let db: ReturnType<typeof signal<object>>;
  let seen: ReturnType<typeof signal<SeenItem[] | undefined>>;
  let matching: ReturnType<typeof signal<PlaceholderGame | null | undefined>>;
  let includeStored: Signal<boolean>;
  let calls: Call[];
  const create = vi.fn();
  const match = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    online = signal(true);
    db = signal({});
    seen = signal<SeenItem[] | undefined>([]);
    matching = signal<PlaceholderGame | null | undefined>(placeholder('Cascadia?'));
    calls = [];
    create.mockReset().mockResolvedValue('new-id');
    match.mockReset().mockResolvedValue(undefined);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'games', component: SearchComponent },
          { path: 'games/p/:id', component: Blank },
          {
            path: 'games/slow',
            component: Blank,
            resolve: { wait: () => new Promise(resolve => setTimeout(resolve, 1000)) },
          },
          {
            path: 'games/refused',
            component: Blank,
            canActivate: [() => new Promise<boolean>(resolve => setTimeout(() => resolve(false), 400))],
          },
          { path: 'games/:bggId', component: Blank },
        ]),
        { provide: NetworkService, useValue: { online } },
        { provide: DbService, useValue: { db } },
        { provide: Placeholders, useValue: { create, match, get: () => matching } },
        {
          provide: GameRepository,
          useValue: {
            search: (q: string) =>
              new Promise<SearchResult>((resolve, reject) => calls.push({ q, resolve, reject })),
            seenBefore: (_query: Signal<string>, stored: Signal<boolean>) => {
              includeStored = stored;
              return seen;
            },
          },
        },
      ],
    });
  });

  afterEach(() => vi.useRealTimers());

  async function render(url = '/games') {
    const opening = RouterTestingHarness.create(url);
    await vi.advanceTimersByTimeAsync(0);
    const harness = await opening;
    // The app does this when it starts; without it the router doesn't notice Back.
    TestBed.inject(Router).setUpLocationChangeListener();
    const el = harness.fixture.nativeElement as HTMLElement;
    const wait = async (ms = 0) => {
      harness.detectChanges();
      await vi.advanceTimersByTimeAsync(ms);
      harness.detectChanges();
      await vi.advanceTimersByTimeAsync(0);
      harness.detectChanges();
    };
    await wait();
    const box = () => el.querySelector<HTMLInputElement>('input')!;
    const type = (text: string) => {
      box().value = text;
      box().dispatchEvent(new Event('input'));
      harness.detectChanges();
    };
    const go = async (to: string) => {
      const going = TestBed.inject(Router).navigateByUrl(to);
      await vi.advanceTimersByTimeAsync(0);
      await going;
      await wait();
    };
    const button = (text: string) => [...el.querySelectorAll('button')].find(b => b.textContent!.includes(text));
    const headings = () => [...el.querySelectorAll('h2')].map(h => h.textContent!.trim());
    return { el, wait, type, box, go, button, headings, url: () => TestBed.inject(Router).url };
  }

  const status0 = () => new HttpErrorResponse({ status: 0 });

  it('searches 300 ms after typing stops, from 2 characters', async () => {
    const { el, wait, type, url } = await render();
    type('c');
    await wait(400);
    expect(calls).toHaveLength(0);
    expect(el.textContent).not.toContain('BoardGameGeek');

    type('ca');
    await wait(200);
    type(' casc ');
    await wait(299);
    expect(calls).toHaveLength(0);
    await wait(1);
    expect(calls.map(c => c.q)).toEqual(['casc']);
    expect(url()).toBe('/games?q=casc');
  });

  it('searches at once on Enter, only once', async () => {
    const { box, type, wait } = await render();
    type('casc');
    box().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await wait();
    expect(calls.map(c => c.q)).toEqual(['casc']);
    await wait(400);
    expect(calls).toHaveLength(1);
  });

  it('shows Seen before, BoardGameGeek and Expansions in order', async () => {
    seen.set([
      { kind: 'game', game: CASCADIA, at: 2 },
      { kind: 'placeholder', placeholder: placeholder('Casc homebrew'), at: 1 },
    ]);
    const { el, wait, headings } = await render('/games?q=casc');
    calls[0].resolve(RESULT);
    await wait();
    expect(headings()).toEqual(['Seen before', 'BoardGameGeek', 'Expansions']);
    const links = [...el.querySelectorAll<HTMLAnchorElement>('li a')];
    expect(links.map(a => a.getAttribute('href'))).toEqual(['/games/1', '/games/p/p1', '/games/1', '/games/2']);
    expect(links[0].textContent).toContain('2021');
    expect(links[3].textContent).toContain('2022 · expands Cascadia');
  });

  it('fills the box from the URL and searches at once', async () => {
    const { box } = await render('/games?q=casc');
    expect(box().value).toBe('casc');
    expect(box().labels![0].textContent).toContain('Search games');
    expect(calls.map(c => c.q)).toEqual(['casc']);
  });

  it('follows the URL when it changes, such as the Games tab clearing it', async () => {
    const { box, go, headings } = await render('/games?q=casc');
    await go('/games');
    expect(box().value).toBe('');
    expect(headings()).toEqual([]);
  });

  it('says it is searching, and only says nothing matches once the answer is in', async () => {
    const { el, wait } = await render('/games?q=zzz');
    expect(el.textContent).toContain('Searching…');
    expect(el.textContent).not.toContain('No games on BoardGameGeek');
    calls[0].resolve({ base: [], expansions: [] });
    await wait();
    expect(el.textContent).toContain('No games on BoardGameGeek match "zzz".');
    expect(el.textContent).not.toContain('Searching…');
  });

  it('offline, shows the empty Seen before line only once the device has been read', async () => {
    online.set(false);
    seen.set(undefined);
    const { el, wait } = await render('/games?q=zzz');
    expect(el.textContent).not.toContain('No games on this device');
    seen.set([]);
    await wait();
    expect(el.textContent).toContain('No games on this device match "zzz".');
  });

  it('hides an empty Seen before section while searching and when BoardGameGeek answers', async () => {
    const { el, wait, headings, type } = await render('/games?q=casc');
    expect(headings()).toEqual(['BoardGameGeek']);
    calls[0].resolve(RESULT);
    await wait();
    expect(headings()).toEqual(['BoardGameGeek', 'Expansions']);
    type('azul');
    await wait(300);
    calls[1].reject(new HttpErrorResponse({ status: 503, error: { error: 'busy' } }));
    await wait();
    expect(headings()).toEqual(['BoardGameGeek']);
    expect(el.textContent).not.toContain('No games on this device');
  });

  it('never says nothing matches before stored games appear after a request with no answer', async () => {
    const { el, wait } = await render('/games?q=azul');
    calls[0].reject(status0());
    // The stored games are being read now; the list from before that was empty.
    seen.set(undefined);
    await wait();
    expect(el.textContent).toContain(OFFLINE_TEXT);
    expect(el.textContent).not.toContain('No games on this device');
    seen.set([{ kind: 'game', game: makeGame(9, 'Azul'), at: 0 }]);
    await wait();
    expect(el.querySelector('li')!.textContent).toContain('Azul');
  });

  it('never shows the results of an older query', async () => {
    const { el, wait, type } = await render('/games?q=casc');
    type('azul');
    await wait(300);
    expect(calls.map(c => c.q)).toEqual(['casc', 'azul']);
    calls[0].resolve(RESULT);
    await wait();
    expect(el.textContent).not.toContain('Cascadia');
    calls[1].resolve({ base: [makeGame(9, 'Azul')], expansions: [] });
    await wait();
    expect(el.textContent).toContain('Azul');

    type('azul s');
    expect(el.querySelectorAll('li')).toHaveLength(0);
    expect(el.textContent).toContain('Searching…');
  });

  it('offline, shows the placeholder button and creates one', async () => {
    online.set(false);
    const { el, wait, type, button, headings, url } = await render();
    type(' Cascadia? ');
    await wait(300);
    expect(calls).toHaveLength(0);
    expect(headings()).toEqual(['Seen before', 'BoardGameGeek']);
    expect(el.textContent).toContain(OFFLINE_TEXT);
    expect(includeStored()).toBe(true);
    const add = button('Add "Cascadia?" as a placeholder game')!;
    add.click();
    add.click();
    await wait();
    expect(create.mock.calls).toEqual([['Cascadia?']]);
    expect(url()).toBe('/games/p/new-id');
  });

  it('never makes a placeholder name longer than the server accepts', async () => {
    online.set(false);
    const long = 'x'.repeat(150);
    const { type, wait, button, box } = await render();
    expect(box().maxLength).toBe(100);
    // A paste or a script can get past the attribute.
    type(long);
    await wait(300);
    expect(box().value).toBe('x'.repeat(100));
    button('as a placeholder')!.click();
    await wait();
    expect(create.mock.calls).toEqual([['x'.repeat(100)]]);
  });

  it('cuts a longer q in the URL to 100 characters', async () => {
    online.set(false);
    const { box, button, wait } = await render(`/games?q=${'y'.repeat(150)}`);
    expect(box().value).toBe('y'.repeat(100));
    button('as a placeholder')!.click();
    await wait();
    expect(create.mock.calls).toEqual([['y'.repeat(100)]]);
  });

  it('says so when the placeholder could not be saved, and lets the user try again', async () => {
    online.set(false);
    create.mockRejectedValueOnce(new Error('quota'));
    const { el, wait, button, url } = await render('/games?q=casc');
    button('as a placeholder')!.click();
    await wait();
    expect(el.querySelector('[role="alert"]')!.textContent).toContain("The placeholder couldn't be saved. Try again.");
    button('as a placeholder')!.click();
    await wait();
    expect(url()).toBe('/games/p/new-id');
  });

  it('opens the placeholder already created when its page could not be opened the first time', async () => {
    online.set(false);
    const { el, wait, button, url } = await render('/games?q=casc');
    vi.spyOn(TestBed.inject(Router), 'navigate').mockRejectedValueOnce(new Error('chunk'));
    button('as a placeholder')!.click();
    await wait();
    expect(el.querySelector('[role="alert"]')!.textContent).toContain("The page couldn't be opened. Try again.");
    button('as a placeholder')!.click();
    await wait();
    expect(create).toHaveBeenCalledTimes(1);
    expect(url()).toBe('/games/p/new-id');
  });

  it('treats a request that got no answer as offline and keeps trying', async () => {
    const { el, wait, button } = await render('/games?q=casc');
    expect(includeStored()).toBe(false);
    calls[0].reject(status0());
    await wait();
    expect(el.textContent).toContain(OFFLINE_TEXT);
    expect(button('as a placeholder')).toBeTruthy();
    expect(includeStored()).toBe(true);

    await wait(10_000);
    expect(calls).toHaveLength(2);
    expect(el.textContent).toContain(OFFLINE_TEXT);
    calls[1].resolve(RESULT);
    await wait();
    expect(el.textContent).toContain('Cascadia: Landmarks');
    await wait(20_000);
    expect(calls).toHaveLength(2);
  });

  it('treats 15 s without an answer as offline, and still takes a late answer', async () => {
    const { el, wait, button } = await render('/games?q=casc');
    await wait(14_900);
    expect(el.textContent).toContain('Searching…');
    await wait(100);
    expect(el.textContent).toContain(OFFLINE_TEXT);
    expect(button('as a placeholder')).toBeTruthy();
    expect(includeStored()).toBe(true);
    calls[0].resolve(RESULT);
    await wait();
    expect(el.textContent).toContain('Cascadia: Landmarks');
  });

  it('keeps a late answer away from a different query', async () => {
    const { el, wait, type } = await render('/games?q=casc');
    await wait(15_000);
    type('azul');
    await wait(300);
    calls[0].resolve(RESULT);
    await wait();
    expect(el.textContent).not.toContain('Cascadia');
    expect(el.textContent).toContain('Searching…');
    await wait(15_000);
    expect(el.textContent).toContain(OFFLINE_TEXT);
    type('wing');
    await wait(300);
    calls[1].reject(status0());
    await wait();
    expect(el.textContent).toContain('Searching…');
  });

  it('stops trying once the screen is left', async () => {
    const { wait, go } = await render('/games?q=casc');
    calls[0].reject(status0());
    await wait();
    await go('/games/1');
    await wait(20_000);
    expect(calls).toHaveLength(1);
  });

  it('searches when the connection returns', async () => {
    online.set(false);
    const { el, wait } = await render('/games?q=casc');
    expect(calls).toHaveLength(0);
    online.set(true);
    await wait();
    expect(calls.map(c => c.q)).toEqual(['casc']);
    expect(el.textContent).not.toContain(OFFLINE_TEXT);
  });

  it('searches again when the connection drops mid-request and returns', async () => {
    const { wait } = await render('/games?q=casc');
    online.set(false);
    await wait();
    online.set(true);
    await wait();
    expect(calls.map(c => c.q)).toEqual(['casc', 'casc']);
  });

  it('does not cancel opening a page when the typing delay ends meanwhile', async () => {
    const { type, wait, url } = await render();
    type('casc');
    void TestBed.inject(Router).navigateByUrl('/games/slow');
    await wait(300);
    await wait(1000);
    expect(url()).toBe('/games/slow');
  });

  it('comes back to the query a page was opened from, however soon after typing', async () => {
    const { type, wait, box, url } = await render('/games?q=casc');
    const location = TestBed.inject(Location);
    for (const [text, delay] of [['azul', 100], ['wing', 300]] as const) {
      type(text);
      // At 300 the app's own URL change has only just started.
      vi.advanceTimersByTime(delay);
      void TestBed.inject(Router).navigateByUrl('/games/slow');
      await wait(1000);
      expect(url()).toBe('/games/slow');
      location.back();
      await wait();
      await wait();
      expect(url()).toBe(`/games?q=${text}`);
      expect(box().value).toBe(text);
    }
  });

  it('keeps the query in the URL when opening a page is called off', async () => {
    const { type, wait, url } = await render();
    type('casc');
    void TestBed.inject(Router).navigateByUrl('/games/refused');
    await wait(300);
    await wait(1000);
    expect(url()).toBe('/games?q=casc');
  });

  it("shows the server's message for other failures, with Seen before and no placeholder button", async () => {
    seen.set([{ kind: 'game', game: CASCADIA, at: 1 }]);
    const { el, wait, button, headings } = await render('/games?q=casc');
    const error = 'Too many searches, try again in a minute';
    calls[0].reject(new HttpErrorResponse({ status: 429, error: { error } }));
    await wait();
    expect(el.textContent).toContain(error);
    expect(headings()).toEqual(['Seen before', 'BoardGameGeek']);
    expect(el.querySelectorAll('li')).toHaveLength(1);
    expect(button('as a placeholder')).toBeUndefined();
    expect(includeStored()).toBe(false);

    button('Try again')!.click();
    await wait();
    expect(calls.map(c => c.q)).toEqual(['casc', 'casc']);
    expect(el.textContent).not.toContain(error);
    calls[1].resolve(RESULT);
    await wait();
    expect(el.textContent).toContain('Cascadia: Landmarks');
  });

  it('asks to log in, with a link, when the login has expired', async () => {
    const { el, wait, button } = await render('/games?q=cascadia');
    calls[0].reject(new HttpErrorResponse({ status: 401, error: { error: 'Unauthorized' } }));
    await wait();
    expect(el.textContent).toContain('Log in to search BoardGameGeek');
    expect(el.textContent).not.toContain('Unauthorized');
    expect(el.querySelector('[role=status]')!.textContent).toBe('Log in to search BoardGameGeek');
    expect(el.querySelector('a[href="/login"]')).not.toBeNull();
    expect(button('Try again')).toBeUndefined();
    expect(button('placeholder')).toBeUndefined();
  });

  it('has a message of its own when the server sends none', async () => {
    const { el, wait } = await render('/games?q=casc');
    calls[0].reject(new HttpErrorResponse({ status: 500, error: '<html>' }));
    await wait();
    expect(el.textContent).toContain('The search failed, try again shortly');
  });

  it('renders the last results at once after coming back', async () => {
    seen.set([{ kind: 'placeholder', placeholder: placeholder('Casc homebrew'), at: 1 }]);
    const { el, wait, go } = await render('/games?q=casc');
    calls[0].resolve(RESULT);
    await wait();
    await go('/games/1');
    seen.set(undefined);
    await go('/games?q=casc');
    expect(el.querySelectorAll('li')).toHaveLength(3);
    expect(calls).toHaveLength(1);
  });

  it("never shows another user's remembered list", async () => {
    seen.set([{ kind: 'placeholder', placeholder: placeholder('Casc homebrew'), at: 1 }]);
    const { el, wait, go } = await render('/games?q=casc');
    calls[0].resolve(RESULT);
    await wait();
    await go('/games/1');
    seen.set(undefined);
    db.set({});
    await go('/games?q=casc');
    expect(el.textContent).not.toContain('Casc homebrew');
  });

  it('uses the dice icon without a thumbnail and when the image fails to load', async () => {
    const { el, wait } = await render('/games?q=casc');
    calls[0].resolve(RESULT);
    await wait();
    expect(el.querySelectorAll('li .fa-dice')).toHaveLength(1);
    el.querySelector('li img')!.dispatchEvent(new Event('error'));
    await wait();
    expect(el.querySelector('li img')).toBeNull();
    expect(el.querySelectorAll('li .fa-dice')).toHaveLength(2);
  });

  describe('in match mode', () => {
    it('choosing a result matches the placeholder and opens the game', async () => {
      const { el, wait, button, url } = await render('/games?q=casc&match=p1');
      expect(el.textContent).toContain('Choose the game for Cascadia?');
      calls[0].resolve(RESULT);
      await wait();
      expect(el.querySelector('li a')).toBeNull();
      button('Landmarks')!.click();
      button('Landmarks')!.click();
      await wait();
      expect(match.mock.calls).toEqual([['p1', 2]]);
      expect(url()).toBe('/games/2');
    });

    it('leaves no way back into match mode after a match', async () => {
      const { wait, go, button, url } = await render('/games/1');
      await go('/games?q=casc&match=p1');
      calls[0].resolve(RESULT);
      await wait();
      button('Landmarks')!.click();
      await wait();
      TestBed.inject(Location).back();
      await wait();
      await wait();
      expect(url()).toBe('/games/1');
    });

    it('does not blame the match when only the page could not be opened', async () => {
      const { el, wait, button } = await render('/games?q=casc&match=p1');
      calls[0].resolve(RESULT);
      await wait();
      vi.spyOn(TestBed.inject(Router), 'navigate').mockRejectedValueOnce(new Error('chunk'));
      button('Landmarks')!.click();
      await wait();
      expect(el.querySelector('[role="alert"]')!.textContent).toContain("The page couldn't be opened. Try again.");
    });

    it('is a normal search when the placeholder is already matched', async () => {
      matching.set({ ...placeholder('Cascadia?'), matchedBggId: 1 });
      const { el, wait } = await render('/games?q=casc&match=p1');
      calls[0].resolve(RESULT);
      await wait();
      expect(el.textContent).not.toContain('Choose the game for');
      expect(el.querySelectorAll('li a')).toHaveLength(2);
    });

    it('keeps the placeholder in the URL while typing', async () => {
      const { type, wait, url } = await render('/games?match=p1');
      type('azul');
      await wait(300);
      expect(url()).toBe('/games?match=p1&q=azul');
    });

    it('lets games seen before be chosen, but not placeholders', async () => {
      seen.set([
        { kind: 'placeholder', placeholder: placeholder('Casc homebrew'), at: 2 },
        { kind: 'game', game: CASCADIA, at: 1 },
      ]);
      const { el, wait } = await render('/games?match=p1');
      const rows = [...el.querySelectorAll('li')];
      expect(rows[0].textContent).toContain('Casc homebrew');
      expect(rows[0].querySelector('a, button')).toBeNull();
      rows[1].querySelector('button')!.click();
      await wait();
      expect(match.mock.calls).toEqual([['p1', 1]]);
    });

    it('says so when the match could not be saved', async () => {
      match.mockRejectedValueOnce(new Error('gone'));
      const { el, wait, button, url } = await render('/games?q=casc&match=p1');
      calls[0].resolve(RESULT);
      await wait();
      button('Landmarks')!.click();
      await wait();
      expect(el.querySelector('[role="alert"]')!.textContent).toContain("The match couldn't be saved. Try again.");
      expect(url()).toBe('/games?q=casc&match=p1');
    });

    it('is a normal search when the placeholder does not exist', async () => {
      matching.set(null);
      const { el, wait } = await render('/games?q=casc&match=p1');
      calls[0].resolve(RESULT);
      await wait();
      expect(el.textContent).not.toContain('Choose the game for');
      expect(el.querySelectorAll('li a')).toHaveLength(2);
    });
  });

  it('shows Powered by BGG linked to boardgamegeek.com', async () => {
    const { el } = await render();
    const credit = el.querySelector<HTMLAnchorElement>('app-bgg-credit a')!;
    expect(credit.textContent!.trim()).toBe('Powered by BGG');
    expect(credit.getAttribute('href')).toBe('https://boardgamegeek.com');
  });
});

describe('SearchComponent with the real device database', () => {
  beforeEach(() => {
    localStorage.setItem('token', fakeToken(Date.now() / 1000 + 3600, { userId: 'S16' }));
    localStorage.setItem('user', JSON.stringify({ id: 'S16', email: 's@example.test', username: 's' }));
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([
          { path: 'games', component: SearchComponent },
          { path: 'games/:bggId', component: Blank },
        ]),
      ],
    });
  });

  afterEach(async () => {
    TestBed.inject(DbService).db()?.close();
    await Dexie.delete('bg-tracker-S16');
    localStorage.clear();
  });

  it('matches a stored placeholder with the chosen game', async () => {
    const id = await TestBed.inject(Placeholders).create('Casc homebrew');
    const harness = await RouterTestingHarness.create(`/games?q=casc&match=${id}`);
    const el = harness.fixture.nativeElement as HTMLElement;
    const settle = (check: () => void) =>
      vi.waitFor(() => {
        harness.detectChanges();
        check();
      });

    await settle(() => expect(el.textContent).toContain('Choose the game for Casc homebrew'));
    TestBed.inject(HttpTestingController)
      .expectOne(r => r.url === '/api/games/search')
      .flush(RESULT);
    const choice = () => [...el.querySelectorAll('button')].find(b => b.textContent!.includes('Landmarks'))!;
    await settle(() => expect(choice()).toBeTruthy());
    choice().click();

    await settle(() => expect(TestBed.inject(Router).url).toBe('/games/2'));
    const db = TestBed.inject(DbService).current();
    expect((await db.placeholder_games.get(id))?.matchedBggId).toBe(2);
    expect((await db.outbox.toArray()).map(entry => entry.record['matchedBggId'])).toEqual([null, 2]);
  });
});
