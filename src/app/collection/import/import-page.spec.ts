import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import Dexie from 'dexie';

import { DbService } from '../../sync/db.service';
import { NetworkService } from '../../sync/network.service';
import { SyncEngine } from '../../sync/sync-engine';
import { CollectionService } from '../collection.service';
import { GameIdentity, ListName } from '../collection.types';
import { entryId } from '../entry-id';
import { loginAs } from '../testing';
import { ImportPageComponent } from './import-page';

@Component({ template: '' })
class Blank {}

const URL = '/api/collection/import-preview';
const PREPARING = 'BoardGameGeek is preparing your collection…';
const realSetTimeout = globalThis.setTimeout;
const ROOT: GameIdentity = { bggId: 1, name: 'Root', kind: 'base' };
const AZUL: GameIdentity = { bggId: 2, name: 'Azul', kind: 'base' };
const CATAN: GameIdentity = { bggId: 3, name: 'Catan', kind: 'base' };
const BRASS: GameIdentity = { bggId: 4, name: 'Brass', kind: 'base' };

describe('ImportPageComponent', () => {
  let http: HttpTestingController;
  let dbs: DbService;
  let online: ReturnType<typeof signal<boolean>>;
  const runNow = vi.fn();
  const addAll = vi.fn();

  beforeEach(() => {
    localStorage.clear();
    online = signal(true);
    runNow.mockReset().mockResolvedValue(undefined);
    addAll.mockReset().mockResolvedValue(undefined);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([
          { path: 'games', component: Blank }, { path: 'play', component: Blank },
          { path: 'login', component: Blank },
          { path: 'collection', component: Blank },
          { path: 'collection/import', component: ImportPageComponent },
        ]),
        { provide: NetworkService, useValue: { online } },
        { provide: SyncEngine, useValue: { runNow } },
        { provide: CollectionService, useValue: { addAll } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    dbs = TestBed.inject(DbService);
    loginAs('A');
  });

  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    dbs.db()?.close();
    await Dexie.delete('bg-tracker-A');
  });

  async function tick(rounds = 10): Promise<void> {
    for (let i = 0; i < rounds; i++) {
      TestBed.tick();
      await vi.advanceTimersByTimeAsync(0);
      await new Promise(resolve => realSetTimeout(resolve, 0));
    }
  }

  async function render() {
    const harness = await RouterTestingHarness.create('/collection/import');
    await tick();
    const el = harness.fixture.nativeElement as HTMLElement;
    const text = () => el.textContent!.replace(/\s+/g, ' ').trim();
    const button = (label: string) =>
      [...el.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent!.replace(/\s+/g, ' ').trim().startsWith(label))!;
    const input = () => el.querySelector<HTMLInputElement>('input[name="username"]')!;
    const section = (name: string) => el.querySelector<HTMLElement>(`section[aria-label="${name}"]`)!;
    const rows = (name: string) =>
      [...(section(name)?.querySelectorAll('label') ?? [])].map(label => {
        const box = label.querySelector<HTMLInputElement>('input')!;
        return `${box.checked ? '[x]' : '[ ]'} ${label.textContent!.replace(/\s+/g, ' ').trim()}`;
      });
    const find = async (username = 'sam') => {
      input().value = username;
      input().dispatchEvent(new Event('input'));
      TestBed.tick();
      button('Find games').click();
      await tick();
    };
    return { el, text, button, input, section, rows, find };
  }

  function request(): TestRequest {
    return http.expectOne(URL);
  }
  const preparing = (req: TestRequest) => req.flush({ status: 'preparing' }, { status: 202, statusText: 'Accepted' });
  async function answer(games: [GameIdentity, ...ListName[]][], removed: [GameIdentity, ListName][] = []): Promise<void> {
    request().flush({
      games: games.map(([g, ...lists]) => ({ ...g, lists })),
      removed: removed.map(([g, list]) => ({ bggId: g.bggId, list })),
    });
    await tick();
  }

  it('syncs, then asks every 5 seconds while BoardGameGeek prepares', async () => {
    let synced = () => {};
    runNow.mockReturnValue(new Promise<void>(resolve => (synced = resolve)));
    const page = await render();
    await page.find('  sam ');
    http.expectNone(URL);
    synced();
    await tick();
    const first = request();
    expect(first.request.body).toEqual({ username: 'sam' });
    preparing(first);
    await tick();
    expect(page.text()).toContain(PREPARING);
    await vi.advanceTimersByTimeAsync(4999);
    http.expectNone(URL);
    await vi.advanceTimersByTimeAsync(1);
    await tick();
    await answer([[ROOT, 'owned']]);
    expect(page.text()).not.toContain(PREPARING);
    expect(page.rows('New')).toEqual(['[x] Root Owned']);
  });

  it('gives up after 2 minutes', async () => {
    const page = await render();
    await page.find();
    for (let i = 0; i < 24; i++) {
      preparing(request());
      await tick(3);
      await vi.advanceTimersByTimeAsync(5000);
      await tick(3);
    }
    expect(page.text()).toContain('BoardGameGeek is taking longer than usual. Try again in a few minutes.');
    http.match(URL);
    await vi.advanceTimersByTimeAsync(10_000);
    http.expectNone(URL);
    expect(page.button('Find games')).toBeDefined();
  });

  it('Cancel stops asking and ignores a late answer', async () => {
    const page = await render();
    await page.find();
    const late = request();
    page.button('Cancel').click();
    await tick();
    expect(page.button('Find games')).toBeDefined();
    if (!late.cancelled) late.flush({ games: [{ ...ROOT, lists: ['owned'] }], removed: [] });
    await tick();
    await vi.advanceTimersByTimeAsync(10_000);
    http.expectNone(URL);
    expect(page.section('New')).toBeNull();
  });

  it('leaving the page stops asking', async () => {
    const page = await render();
    await page.find();
    preparing(request());
    await tick();
    await TestBed.inject(Router).navigateByUrl('/games');
    await vi.advanceTimersByTimeAsync(10_000);
    http.expectNone(URL);
  });

  async function review() {
    await dbs.current().collection_entries.add({ ...BRASS, id: 'b', list: 'owned', updatedAt: '' });
    const page = await render();
    await page.find();
    await answer([[ROOT, 'owned', 'want_to_play'], [AZUL, 'wishlist'], [BRASS, 'owned'], [CATAN, 'owned']], [[CATAN, 'owned']]);
    return page;
  }

  it('shows what is new, removed before and already there', async () => {
    const page = await review();
    expect(page.text()).toContain('2 games to add · 1 already in your lists');
    expect(page.rows('New')).toEqual(['[x] Azul Wishlist', '[x] Root Owned, Want to Play']);
    expect(page.rows('Removed before')).toEqual(['[ ] Catan Owned']);
    expect(page.button('Add 2 games').disabled).toBe(false);
    page.section('New').querySelector('input')!.click();
    TestBed.tick();
    expect(page.button('Add 1 game').disabled).toBe(false);
    page.section('New').querySelectorAll('input')[1].click();
    TestBed.tick();
    expect(page.button('Add 0 games').disabled).toBe(true);
  });

  it('counts a removal still in the outbox as removed before', async () => {
    await dbs.current().outbox.add({
      mutationId: 'm', table: 'collection_entries', op: 'delete', recordId: await entryId('A', ROOT.bggId, 'owned'),
      record: { id: 'x' }, attempts: 0,
    });
    const page = await render();
    await page.find();
    await answer([[ROOT, 'owned']]);
    expect(page.rows('Removed before')).toEqual(['[ ] Root Owned']);
    expect(page.section('New')).toBeNull();
  });

  it('selects all and none per section', async () => {
    const page = await review();
    const press = (name: string, label: string) => {
      [...page.section(name).querySelectorAll('button')].find(b => b.textContent!.trim() === label)!.click();
      TestBed.tick();
    };
    press('New', 'Select none');
    expect(page.rows('New').every(row => row.startsWith('[ ]'))).toBe(true);
    press('Removed before', 'Select all');
    expect(page.rows('Removed before')).toEqual(['[x] Catan Owned']);
    expect(page.rows('New').every(row => row.startsWith('[ ]'))).toBe(true);
    press('New', 'Select all');
    expect(page.button('Add 3 games')).toBeDefined();
  });

  it('adds exactly what is ticked, once, then opens the collection', async () => {
    const page = await review();
    page.section('New').querySelector('input')!.click();
    TestBed.tick();
    const add = page.button('Add 1 game');
    add.click();
    add.click();
    await tick();
    expect(addAll).toHaveBeenCalledTimes(1);
    expect(addAll).toHaveBeenCalledWith([{ game: ROOT, list: 'owned' }, { game: ROOT, list: 'want_to_play' }]);
    expect(TestBed.inject(Router).url).toBe('/collection');
  });

  it('stays on the review when saving fails', async () => {
    addAll.mockRejectedValue(new Error('full'));
    const page = await review();
    page.button('Add 2 games').click();
    await tick();
    expect(page.el.querySelector('[role="alert"]')!.textContent).toContain("couldn't be added");
    expect(page.button('Add 2 games').disabled).toBe(false);
  });

  it('can still add after the connection drops', async () => {
    const page = await review();
    online.set(false);
    TestBed.tick();
    page.button('Add 2 games').click();
    await tick();
    expect(addAll).toHaveBeenCalled();
  });

  it('says when there is nothing to add', async () => {
    await dbs.current().collection_entries.add({ ...BRASS, id: 'b', list: 'owned', updatedAt: '' });
    const page = await render();
    await page.find();
    await answer([[BRASS, 'owned']]);
    expect(page.text()).toContain('Your lists already have everything from BoardGameGeek.');
    await page.find();
    await answer([]);
    expect(page.text()).toContain('This BoardGameGeek collection has no games to import.');
  });

  it.each([
    [404, 'No BoardGameGeek user is named "sam"'],
    [503, 'BoardGameGeek is busy, try again shortly'],
  ])("shows the server's message for a %s", async (status, error) => {
    const page = await render();
    await page.find();
    request().flush({ error }, { status, statusText: 'x' });
    await tick();
    expect(page.text()).toContain(error);
    expect(page.button('Find games')).toBeDefined();
  });

  it('asks to log in when the login expires while waiting', async () => {
    const page = await render();
    await page.find();
    preparing(request());
    await tick();
    await vi.advanceTimersByTimeAsync(5000);
    await tick();
    request().flush({ error: 'Unauthorized' }, { status: 401, statusText: 'x' });
    await tick();
    expect([...page.el.querySelectorAll('a')].map(a => a.getAttribute('href'))).toContain('/login');
    await vi.advanceTimersByTimeAsync(10_000);
    http.expectNone(URL);
    expect(addAll).not.toHaveBeenCalled();
  });

  it('needs a connection to start', async () => {
    online.set(false);
    const page = await render();
    expect(page.text()).toContain('Importing needs a connection');
    expect(page.button('Find games')).toBeUndefined();
  });

  it('remembers the last username on this device', async () => {
    const page = await render();
    expect(page.button('Find games').disabled).toBe(true);
    await page.find('sam');
    request();
    expect((await dbs.current().meta.get('bggUsername'))?.value).toBe('sam');
  });

  it('fills in the remembered username', async () => {
    await dbs.current().meta.put({ key: 'bggUsername', value: 'sam' });
    const page = await render();
    expect(page.input().value).toBe('sam');
  });
});
