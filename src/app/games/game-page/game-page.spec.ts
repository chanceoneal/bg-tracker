import { Component, DestroyRef, WritableSignal, computed, inject, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import { CollectionService } from '../../collection/collection.service';
import { CollectionEntry, ListName } from '../../collection/collection.types';
import { FriendsService } from '../../friends/friends.service';
import { PageTitle } from '../../shell/page-title';
import { CachedGame } from '../../sync/app-db';
import { DbService } from '../../sync/db.service';
import { ScoresheetsService } from '../../plays/scoresheets.service';
import { StatsService } from '../../stats/stats.service';
import { NetworkService } from '../../sync/network.service';
import { GameRepository } from '../game-repository';
import { GamePageComponent } from './game-page';

@Component({ template: '' })
class Blank {}

const OFFLINE_TEXT = "This game isn't available offline yet.";
const FAILED_TEXT = "This game couldn't be loaded.";

function makeGame(bggId: number, name: string, extra: Partial<CachedGame> = {}): CachedGame {
  return {
    bggId, kind: 'base', name, year: null, minPlayers: null, maxPlayers: null, bestPlayers: [], minTime: null,
    maxTime: null, playingTime: null, weight: null, bggRating: null, bggRatingsCount: null, description: '',
    imageUrl: null, thumbnailUrl: null, fetchedAt: '2026-12-18T00:00:00Z', expansions: [], baseGames: [],
    cachedAt: 0, ...extra,
  };
}

const CASCADIA = makeGame(1, 'Cascadia', {
  year: 2021, minPlayers: 1, maxPlayers: 4, bestPlayers: [3, 4], minTime: 30, maxTime: 45, playingTime: 45,
  weight: 1.85, bggRating: 7.94, description: 'Tiles & <b>tokens</b>\n\nSecond paragraph',
  imageUrl: '/img/bgg/large.jpg', thumbnailUrl: '/img/bgg/small.jpg',
  expansions: [{ bggId: 2, name: 'Cascadia: Landmarks' }],
});
const LANDMARKS = makeGame(2, 'Cascadia: Landmarks', {
  kind: 'expansion',
  baseGames: [{ bggId: 1, name: 'Cascadia' }, { bggId: 9, name: 'Cascadia Junior' }],
});

describe('GamePageComponent', () => {
  let online: WritableSignal<boolean>;
  let db: WritableSignal<object>;
  let copies: Map<number, WritableSignal<CachedGame | null | undefined>>;
  let stopped: number[];
  let entries: WritableSignal<CollectionEntry[] | undefined>;
  let games: WritableSignal<ReadonlyMap<number, CachedGame>>;
  const setList = vi.fn();
  const recordView = vi.fn();
  const retry = vi.fn();

  const copy = (id: number) => {
    if (!copies.has(id)) copies.set(id, signal<CachedGame | null | undefined>(undefined));
    return copies.get(id)!;
  };

  beforeEach(() => {
    online = signal(true);
    const none = { toArray: async () => [] };
    db = signal({ ratings: none, friend_ratings: none });
    copies = new Map();
    entries = signal<CollectionEntry[] | undefined>([]);
    games = signal(new Map());
    setList.mockReset().mockResolvedValue({ added: [], removed: [] });
    stopped = [];
    recordView.mockReset().mockResolvedValue(undefined);
    retry.mockReset();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'games', component: Blank }, { path: 'play', component: Blank },
          { path: 'games/:bggId', component: GamePageComponent },
        ]),
        { provide: NetworkService, useValue: { online } },
        { provide: DbService, useValue: { db } },
        { provide: ScoresheetsService, useValue: { loaded: () => true, find: () => null } },
        { provide: FriendsService, useValue: { friends: signal([]) } },
        { provide: StatsService, useValue: { counted: signal([]) } },
        {
          provide: CollectionService,
          useFactory: () => ({
            entries,
            games,
            listsByGame: computed(() => new Map((entries() ?? []).map(e => [e.bggId, new Set([e.list])]))),
            set: setList,
          }),
        },
        {
          provide: GameRepository,
          useValue: {
            recordView,
            game: (id: number) => {
              inject(DestroyRef).onDestroy(() => stopped.push(id));
              // A signal of its own per call, like the real one.
              const source = copy(id);
              return Object.assign(() => source(), { retry });
            },
          },
        },
      ],
    });
  });

  async function render(id = 1) {
    const harness = await RouterTestingHarness.create(`/games/${id}`);
    const el = harness.fixture.nativeElement as HTMLElement;
    const settle = () => harness.fixture.whenStable();
    await settle();
    const go = async (url: string) => {
      await TestBed.inject(Router).navigateByUrl(url);
      await settle();
    };
    const set = async (gameId: number, value: CachedGame | null | undefined) => {
      copy(gameId).set(value);
      await settle();
    };
    const facts = () => [...el.querySelectorAll('dl > div')].map(f => f.textContent!.replace(/\s+/g, ' ').trim());
    const link = (text: string) =>
      [...el.querySelectorAll('a')].find(a => a.textContent!.trim() === text) as HTMLAnchorElement | undefined;
    const headings = () => [...el.querySelectorAll('h2')].map(h => h.textContent!.trim());
    const button = (text: string) => [...el.querySelectorAll('button')].find(b => b.textContent!.includes(text));
    const title = () => TestBed.inject(PageTitle).title();
    return { el, settle, go, set, facts, link, headings, button, title };
  }

  it('shows a spinner until the game is known, under the title of the route', async () => {
    const { el, set, title } = await render();
    expect(el.querySelector('[role="status"]')!.textContent).toContain('Loading');
    const untitled = title();
    await set(1, CASCADIA);
    expect(el.querySelector('.fa-spinner')).toBeNull();
    expect(title()).toBe('Cascadia');
    await set(1, null);
    expect(title()).toBe(untitled);
  });

  it('shows a saved copy offline with its expansions', async () => {
    online.set(false);
    copy(1).set(CASCADIA);
    const { el, facts, link, headings } = await render();
    expect(el.textContent).toContain('Cascadia 2021');
    expect(facts()).toEqual(['Players 1–4 (best 3–4)', 'Time 30–45 min', 'Weight 1.9 / 5', 'BGG rating 7.9']);
    expect(headings()).toEqual(['Expansions']);
    expect(link('Cascadia: Landmarks')!.getAttribute('href')).toBe('/games/2');
    expect(el.textContent).not.toContain(OFFLINE_TEXT);
  });

  it('shows the description as text, never as HTML', async () => {
    copy(1).set(CASCADIA);
    const { el } = await render();
    const description = el.querySelector('.whitespace-pre-line')!;
    expect(description.textContent).toBe('Tiles & <b>tokens</b>\n\nSecond paragraph');
    expect(description.querySelector('b')).toBeNull();
  });

  it('leaves out everything there is no data for', async () => {
    copy(1).set(makeGame(1, 'Sparse'));
    const { el, headings } = await render();
    expect(el.querySelector('dl')).toBeNull();
    expect(el.querySelector('.whitespace-pre-line')).toBeNull();
    expect(headings()).toEqual([]);
    expect(el.querySelector('img')).toBeNull();
    expect(el.querySelector('.fa-dice')).not.toBeNull();
    expect(el.textContent).not.toContain('null');
  });

  it('falls back from the picture to the thumbnail to the dice icon, and tries again once online', async () => {
    online.set(false);
    copy(1).set(CASCADIA);
    const { el, settle } = await render();
    const src = () => el.querySelector('img')?.getAttribute('src');
    const fail = async () => {
      el.querySelector('img')!.dispatchEvent(new Event('error'));
      await settle();
    };
    expect(src()).toBe('/img/bgg/large.jpg');
    await fail();
    expect(src()).toBe('/img/bgg/small.jpg');
    await fail();
    expect(src()).toBeUndefined();
    expect(el.querySelector('.fa-dice')).not.toBeNull();
    online.set(true);
    await settle();
    expect(src()).toBe('/img/bgg/large.jpg');
  });

  it("offline without a copy, says it isn't available yet", async () => {
    online.set(false);
    copy(1).set(null);
    const { el, link, button } = await render();
    expect(el.textContent).toContain(OFFLINE_TEXT);
    expect(el.textContent).not.toContain(FAILED_TEXT);
    expect(button('Try again')).toBeUndefined();
    expect(link('Back to search')!.getAttribute('href')).toBe('/games');
  });

  it("online when the game can't be fetched, offers to try again", async () => {
    copy(1).set(null);
    const { el, link, button } = await render();
    expect(el.textContent).toContain(FAILED_TEXT);
    expect(el.textContent).not.toContain(OFFLINE_TEXT);
    expect(link('Back to search')).toBeDefined();
    button('Try again')!.click();
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('lists Expands for an expansion', async () => {
    copy(2).set(LANDMARKS);
    const { headings, link } = await render(2);
    expect(headings()).toEqual(['Expands']);
    expect(link('Cascadia')!.getAttribute('href')).toBe('/games/1');
    expect(link('Cascadia Junior')!.getAttribute('href')).toBe('/games/9');
  });

  it('links to the game on BoardGameGeek and records the view', async () => {
    copy(1).set(CASCADIA);
    const { el, link } = await render();
    const bgg = link('View on BoardGameGeek')!;
    expect(bgg.href).toBe('https://boardgamegeek.com/boardgame/1');
    expect(bgg.target).toBe('_blank');
    expect(bgg.rel).toBe('noopener');
    expect(el.querySelector('app-bgg-credit')).not.toBeNull();
    expect(recordView.mock.calls).toEqual([[1]]);
  });

  it('records one view per opening, once the game is found', async () => {
    const { set, go } = await render();
    expect(recordView).not.toHaveBeenCalled();
    await set(1, CASCADIA);
    await set(1, { ...CASCADIA, cachedAt: 5 });
    expect(recordView.mock.calls).toEqual([[1]]);
    copy(3).set(null);
    await go('/games/3');
    expect(recordView.mock.calls).toEqual([[1]]);
    await go('/games/1');
    expect(recordView.mock.calls).toEqual([[1], [1]]);
  });

  it('ignores a view that cannot be recorded', async () => {
    recordView.mockRejectedValue(new Error('No user database'));
    copy(1).set(CASCADIA);
    const { el } = await render();
    // An unhandled rejection would fail the run.
    await new Promise(resolve => setTimeout(resolve));
    expect(el.textContent).toContain('Cascadia 2021');
  });

  it('follows a link to another game without showing the previous one there', async () => {
    copy(1).set(CASCADIA);
    const { el, go, set, title } = await render();
    expect(stopped).toEqual([]);
    await go('/games/2');
    expect(el.textContent).not.toContain('Cascadia');
    expect(title()).not.toBe('Cascadia');
    expect(stopped).toEqual([1]);
    await set(2, LANDMARKS);
    expect(title()).toBe('Cascadia: Landmarks');
    expect(recordView.mock.calls).toEqual([[1], [2]]);
    await go('/games');
    expect(stopped).toEqual([1, 2]);
    expect(title()).not.toBe('Cascadia: Landmarks');
  });

  it('shows a game opened before at once, so Back can restore the scroll position', async () => {
    copy(1).set(CASCADIA);
    const { el, go, set } = await render();
    await go('/games');
    copy(1).set(undefined);
    await go('/games/1');
    expect(el.textContent).toContain('Cascadia 2021');
    await set(1, null);
    expect(el.textContent).not.toContain('Cascadia 2021');

    // Never from another user's database.
    await set(1, undefined);
    db.set({});
    await go('/games');
    await go('/games/1');
    expect(el.textContent).not.toContain('Cascadia 2021');
  });

  describe('lists', () => {
    const entry = (game: CachedGame, list: ListName = 'owned'): CollectionEntry => ({
      id: `${game.bggId}-${list}`, bggId: game.bggId, name: game.name, kind: game.kind, list, updatedAt: '',
    });
    const HILLS = { bggId: 3, name: 'Cascadia: Rolling Hills' };
    const WITH_TWO = { ...CASCADIA, expansions: [HILLS, ...CASCADIA.expansions] };
    const labels = (el: HTMLElement) => [...el.querySelectorAll('button[aria-pressed]')].map(b => b.getAttribute('aria-label'));

    it('has all three lists for the game and Owned for each expansion', async () => {
      copy(1).set(CASCADIA);
      const { el } = await render();
      expect(labels(el)).toEqual([
        'Cascadia: Owned', 'Cascadia: Wishlist', 'Cascadia: Want to Play', 'Cascadia: Landmarks: Owned',
      ]);
      el.querySelector<HTMLButtonElement>('[aria-label="Cascadia: Landmarks: Owned"]')!.click();
      expect(setList).toHaveBeenCalledWith({ bggId: 2, name: 'Cascadia: Landmarks', kind: 'expansion' }, 'owned', true);
    });

    it("has all three lists on an expansion's page, and none for its base games", async () => {
      copy(2).set(LANDMARKS);
      const { el } = await render(2);
      expect(labels(el)).toHaveLength(3);
      expect(labels(el)[0]).toBe('Cascadia: Landmarks: Owned');
    });

    it('lists owned expansions first, in an order that stays while the page is open', async () => {
      copy(1).set(WITH_TWO);
      entries.set(undefined);
      const { el, settle, go } = await render();
      const names = () => [...el.querySelectorAll('li a')].map(a => a.textContent!.trim());
      expect(names()).toEqual([HILLS.name, 'Cascadia: Landmarks']);
      entries.set([entry(LANDMARKS)]);
      await settle();
      expect(names()).toEqual(['Cascadia: Landmarks', HILLS.name]);
      entries.set([entry(makeGame(3, HILLS.name, { kind: 'expansion' }))]);
      await settle();
      expect(names()).toEqual(['Cascadia: Landmarks', HILLS.name]);
      await go('/games');
      await go('/games/1');
      expect(names()).toEqual([HILLS.name, 'Cascadia: Landmarks']);
    });

    it('shows the players with owned expansions only when they change the range', async () => {
      copy(1).set(CASCADIA);
      const { facts, settle } = await render();
      expect(facts()[0]).toBe('Players 1–4 (best 3–4)');
      entries.set([entry(LANDMARKS)]);
      games.set(new Map([[2, { ...LANDMARKS, minPlayers: 1, maxPlayers: 4 }]]));
      await settle();
      expect(facts()[0]).toBe('Players 1–4 (best 3–4)');
      games.set(new Map([[2, { ...LANDMARKS, minPlayers: 1, maxPlayers: 6 }]]));
      await settle();
      expect(facts()[0]).toBe('Players 1–4 (best 3–4)1–6 with yours');
    });
  });
});
