import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import Dexie from 'dexie';

import { CachedGame } from '../../sync/app-db';
import { DbService } from '../../sync/db.service';
import { SyncStore } from '../../sync/sync-store';
import { DetailsLoader } from '../details-loader';
import { CollectionService } from '../collection.service';
import { ListName } from '../collection.types';
import { loginAs, makeGame } from '../testing';
import { CollectionPageComponent } from './collection-page';

@Component({ template: '' })
class Blank {}

const CASCADIA = makeGame(1, 'Cascadia', { minPlayers: 1, maxPlayers: 4, minTime: 30, maxTime: 45, playingTime: 45, weight: 1.8 });
const ROOT = makeGame(2, 'Root', { minPlayers: 2, maxPlayers: 4, minTime: 60, maxTime: 90, playingTime: 90, weight: 3.8 });
const RIVERFOLK = makeGame(3, 'Riverfolk', { kind: 'expansion', minPlayers: 1, maxPlayers: 6, baseGames: [{ bggId: 2, name: 'Root' }] });
const MYSTERY = makeGame(4, 'Mystery');

describe('CollectionPageComponent', () => {
  const progress = signal<{ loaded: number; total: number } | null>(null);
  const realMatchMedia = window.matchMedia;
  let dbs: DbService;

  beforeEach(() => {
    localStorage.clear();
    progress.set(null);
    screen(true);
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([
          { path: 'games', component: Blank }, { path: 'play', component: Blank },
          { path: 'collection', component: CollectionPageComponent },
        ]),
        { provide: DetailsLoader, useValue: { progress } },
      ],
    });
    dbs = TestBed.inject(DbService);
    loginAs('A');
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    window.matchMedia = realMatchMedia;
    dbs.db()?.close();
    await Dexie.delete('bg-tracker-A');
  });

  function screen(wide: boolean): void {
    window.matchMedia = ((media: string) => ({
      matches: wide, media, addEventListener: () => {}, removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia;
  }

  async function own(games: [CachedGame, ...ListName[]][], stored = true): Promise<void> {
    if (stored) await dbs.current().games.bulkPut(games.map(([game]) => game));
    await TestBed.inject(CollectionService).addAll(
      games.flatMap(([game, ...lists]) => lists.map(list => ({ game, list }))),
    );
  }

  async function render(url = '/collection') {
    const harness = await RouterTestingHarness.create(url);
    const el = harness.fixture.nativeElement as HTMLElement;
    const text = () => el.textContent!.replace(/\s+/g, ' ').trim();
    const until = (check: () => void) =>
      vi.waitFor(() => {
        TestBed.tick();
        check();
      });
    const names = () => [...el.querySelectorAll('[data-game]')].map(row => row.getAttribute('data-game'));
    const button = (label: string) =>
      [...el.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent!.trim().startsWith(label))!;
    const box = (label: string) => el.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
    const tabs = () => [...el.querySelectorAll('[aria-label="Lists"] button')].map(b => b.textContent!.replace(/\s+/g, ' ').trim());
    const current = () => el.querySelector('[aria-label="Lists"] [aria-pressed="true"]')!.textContent!.replace(/\s+/g, ' ').trim();
    const filter = (value: string) => {
      const input = el.querySelector<HTMLInputElement>('input[type="search"]')!;
      input.value = value;
      input.dispatchEvent(new Event('input'));
      TestBed.tick();
    };
    return { el, text, until, names, button, box, tabs, current, filter };
  }

  it('opens All on a computer', async () => {
    await own([[CASCADIA, 'owned'], [ROOT, 'wishlist']]);
    const page = await render();
    await page.until(() => expect(page.names()).toEqual(['Cascadia', 'Root']));
    expect(page.tabs()).toEqual(['All · 2', 'Owned · 1', 'Wishlist · 1', 'Want to Play · 0']);
    expect(page.current()).toBe('All · 2');
  });

  it.each(['/collection', '/collection?list=all', '/collection?list=sold'])('opens Owned on a phone for %s', async url => {
    screen(false);
    await own([[CASCADIA, 'owned'], [ROOT, 'wishlist']]);
    const page = await render(url);
    await page.until(() => expect(page.names()).toEqual(['Cascadia']));
    expect(page.tabs()).toEqual(['Owned · 1', 'Wishlist · 1', 'Want to Play · 0']);
  });

  it('choosing a list changes the address in place', async () => {
    await own([[CASCADIA, 'owned'], [ROOT, 'wishlist']]);
    const page = await render();
    await page.until(() => expect(page.names()).toHaveLength(2));
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate');
    page.button('Wishlist').click();
    await page.until(() => expect(page.names()).toEqual(['Root']));
    expect(TestBed.inject(Router).url).toBe('/collection?list=wishlist');
    expect(navigate.mock.calls[0][1]).toMatchObject({ replaceUrl: true });
  });

  it('filters by name without changing the counts', async () => {
    await own([[CASCADIA, 'owned'], [ROOT, 'owned']]);
    const page = await render();
    await page.until(() => expect(page.names()).toHaveLength(2));
    page.filter(' rOO');
    expect(page.names()).toEqual(['Root']);
    expect(page.tabs()[0]).toBe('All · 2');
    page.filter('xyz');
    expect(page.names()).toEqual([]);
    expect(page.text()).toContain('No games match "xyz".');
  });

  it('counts owned expansions with their base game', async () => {
    await own([[ROOT, 'owned'], [RIVERFOLK, 'owned']]);
    const page = await render();
    await page.until(() => expect(page.names()).toEqual(['Root']));
    expect(page.text()).toContain('+1 expansion');
    expect(page.text()).toContain('1–6');
  });

  it('a checkbox changes the list, and owning a game takes it off Wishlist', async () => {
    await own([[ROOT, 'wishlist']]);
    const page = await render();
    await page.until(() => expect(page.box('Root: Wishlist')?.checked).toBe(true));
    expect(page.box('Root: Owned').checked).toBe(false);
    page.box('Root: Owned').click();
    await page.until(() => expect(page.box('Root: Wishlist').checked).toBe(false));
    expect(page.box('Root: Owned').checked).toBe(true);
    expect(page.button('Undo')).toBeUndefined();
  });

  it('offers Undo when a row leaves the list on screen', async () => {
    const timers = vi.spyOn(globalThis, 'setTimeout');
    await own([[CASCADIA, 'owned'], [ROOT, 'owned', 'want_to_play']]);
    const page = await render();
    await page.until(() => expect(page.names()).toHaveLength(2));
    page.box('Cascadia: Owned').click();
    await page.until(() => expect(page.names()).toEqual(['Root']));
    expect(page.el.querySelector('[role="status"]')!.textContent).toContain('Removed Cascadia from Owned.');
    page.button('Undo').click();
    await page.until(() => expect(page.names()).toEqual(['Cascadia', 'Root']));
    expect(page.button('Undo')).toBeUndefined();

    page.box('Cascadia: Owned').click();
    await page.until(() => expect(page.button('Undo')).toBeDefined());
    const hide = timers.mock.calls.filter(([, delay]) => delay === 8000).at(-1)![0] as () => void;
    hide();
    TestBed.tick();
    expect(page.button('Undo')).toBeUndefined();
  });

  it('says where a game went when owning it takes it off the Wishlist on screen', async () => {
    await own([[ROOT, 'wishlist']]);
    const page = await render('/collection?list=wishlist');
    await page.until(() => expect(page.names()).toEqual(['Root']));
    page.box('Root: Owned').click();
    await page.until(() => expect(page.text()).toContain('Moved Root to Owned.'));
    page.button('Undo').click();
    await page.until(() => expect(page.names()).toEqual(['Root']));
  });

  it('sorts by a column heading and reverses on the second click', async () => {
    await own([[CASCADIA, 'owned'], [ROOT, 'owned'], [MYSTERY, 'owned']]);
    const page = await render();
    await page.until(() => expect(page.names()).toEqual(['Cascadia', 'Mystery', 'Root']));
    const heading = () => [...page.el.querySelectorAll('th')].find(th => th.textContent!.includes('Weight'))!;
    expect(heading().getAttribute('aria-sort')).toBeNull();
    page.button('Weight').click();
    TestBed.tick();
    expect(page.names()).toEqual(['Cascadia', 'Root', 'Mystery']);
    expect(heading().getAttribute('aria-sort')).toBe('ascending');
    page.button('Weight').click();
    TestBed.tick();
    expect(page.names()).toEqual(['Root', 'Cascadia', 'Mystery']);
    expect(heading().getAttribute('aria-sort')).toBe('descending');
  });

  it('shows how many details are loaded', async () => {
    progress.set({ loaded: 40, total: 120 });
    await own([[CASCADIA, 'owned']], false);
    const page = await render();
    await page.until(() => expect(page.names()).toEqual(['Cascadia']));
    expect(page.text()).toContain('Loading details · 40 of 120');
    expect(page.text()).toContain('–');
  });

  it('explains empty lists, but not while they are loading', async () => {
    const page = await render();
    expect(page.text()).not.toContain('No games yet');
    await page.until(() => expect(page.text()).toContain('No games yet'));
    const links = [...page.el.querySelectorAll('a')].map(a => a.getAttribute('href'));
    expect(links).toEqual(expect.arrayContaining(['/collection/import', '/games']));
    page.button('Wishlist').click();
    await page.until(() => expect(page.text()).toContain('Nothing on your Wishlist yet.'));
    page.button('Want to Play').click();
    await page.until(() => expect(page.text()).toContain('Nothing on your Want to Play list yet.'));
  });

  it('shows an error and puts the checkbox back when saving fails', async () => {
    await own([[ROOT, 'owned']]);
    const page = await render();
    await page.until(() => expect(page.names()).toEqual(['Root']));
    vi.spyOn(TestBed.inject(SyncStore), 'apply').mockRejectedValue(new Error('full'));
    page.box('Root: Want to Play').click();
    await page.until(() => expect(page.el.querySelector('[role="alert"]')!.textContent).toContain("couldn't be saved"));
    expect(page.box('Root: Want to Play').checked).toBe(false);
  });

  it('shows rows that open the game on a phone, without checkboxes', async () => {
    screen(false);
    await own([[ROOT, 'owned'], [CASCADIA, 'owned']]);
    const page = await render();
    await page.until(() => expect(page.names()).toEqual(['Cascadia', 'Root']));
    expect(page.el.querySelector('table')).toBeNull();
    expect(page.el.querySelector('input[type="checkbox"]')).toBeNull();
    expect(page.el.querySelector('[data-game="Root"] a')!.getAttribute('href')).toBe('/games/2');
    expect(page.text()).toContain('1–4 players · 30–45 min');
  });

  it('marks expansions that have their own row', async () => {
    await own([[RIVERFOLK, 'owned']]);
    const page = await render();
    await page.until(() => expect(page.names()).toEqual(['Riverfolk']));
    expect(page.el.querySelector('[data-game="Riverfolk"]')!.textContent).toContain('Expansion');
  });
});
