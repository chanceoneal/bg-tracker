import { Component, Injector, runInInjectionContext } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import Dexie from 'dexie';

import { AuthService } from '../services/auth.service';
import { DbService } from '../sync/db.service';
import { SYNC_SCHEDULER } from '../sync/sync-store';
import { Placeholders } from './placeholders';

@Component({ template: '' })
class Blank {}

describe('Placeholders', () => {
  let placeholders: Placeholders;
  let dbs: DbService;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: 'games', component: Blank }, { path: 'play', component: Blank }]),
        { provide: SYNC_SCHEDULER, useValue: { schedule: () => {} } },
      ],
    });
    const auth = TestBed.inject(AuthService);
    dbs = TestBed.inject(DbService);
    auth.login({ email: 'A@b.co', password: 'hunter22' });
    TestBed.inject(HttpTestingController)
      .expectOne('/api/auth/login')
      .flush({ token: 't', user: { id: 'A', email: 'A@b.co', username: 'A' } });
    TestBed.tick();
    placeholders = TestBed.inject(Placeholders);
  });

  afterEach(async () => {
    dbs.db()?.close();
    await Dexie.delete('bg-tracker-A');
    await Dexie.delete('bg-tracker-B');
  });

  it('creates, renames, matches and removes placeholders through the sync store', async () => {
    const id = await placeholders.create('Homebrew');
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    const db = dbs.current();
    expect(await db.placeholder_games.get(id)).toMatchObject({ name: 'Homebrew', matchedBggId: null });
    expect((await db.placeholder_games.get(id))?.createdAt).toBeTruthy();

    await placeholders.rename(id, 'Better name');
    expect(await db.placeholder_games.get(id)).toMatchObject({ name: 'Better name', matchedBggId: null });

    await placeholders.match(id, 42);
    const matched = await db.placeholder_games.get(id);
    expect(matched).toMatchObject({ name: 'Better name', matchedBggId: 42 });
    expect(matched?.createdAt).toBeTruthy();

    const outbox = await db.outbox.orderBy('localSeq').toArray();
    expect(outbox.map(o => o.op)).toEqual(['upsert', 'upsert', 'upsert']);
    expect(outbox.map(o => o.record)).toEqual([
      { id, name: 'Homebrew', matchedBggId: null },
      { id, name: 'Better name', matchedBggId: null },
      { id, name: 'Better name', matchedBggId: 42 },
    ]);

    await placeholders.remove(id);
    expect(await db.placeholder_games.get(id)).toBeUndefined();
    const last = (await db.outbox.orderBy('localSeq').toArray()).at(-1);
    expect(last).toMatchObject({ op: 'delete', recordId: id });
  });

  it('rejects changes to a placeholder that does not exist', async () => {
    await expect(placeholders.rename('nope', 'x')).rejects.toThrow();
    await expect(placeholders.match('nope', 1)).rejects.toThrow();
    expect(await dbs.current().outbox.count()).toBe(0);
  });

  it('exposes a live placeholder: undefined while loading, null when missing', async () => {
    const injector = TestBed.inject(Injector);
    const id = await placeholders.create('Homebrew');
    const found = runInInjectionContext(injector, () => placeholders.get(id));
    const missing = runInInjectionContext(injector, () => placeholders.get('nope'));
    expect(found()).toBeUndefined();
    await vi.waitFor(() => {
      TestBed.tick();
      expect(found()?.name).toBe('Homebrew');
      expect(missing()).toBeNull();
    });
    await placeholders.rename(id, 'Renamed');
    await vi.waitFor(() => {
      TestBed.tick();
      expect(found()?.name).toBe('Renamed');
    });
  });

  it('writes nothing when the user changes between reading and saving', async () => {
    const id = await placeholders.create('Homebrew');
    const auth = TestBed.inject(AuthService);
    const http = TestBed.inject(HttpTestingController);
    const dbA = dbs.current();
    const table = dbA.placeholder_games;
    const realGet = table.get.bind(table) as (key: string) => Promise<unknown>;
    vi.spyOn(table, 'get').mockImplementation((async (key: string) => {
      const found = await realGet(key);
      auth.logout();
      TestBed.tick();
      auth.login({ email: 'B@b.co', password: 'hunter22' });
      http.expectOne('/api/auth/login').flush({ token: 't2', user: { id: 'B', email: 'B@b.co', username: 'B' } });
      TestBed.tick();
      return found;
    }) as never);
    await expect(placeholders.rename(id, 'Stolen')).rejects.toThrow();
    const dbB = dbs.current();
    expect(dbB.name).toBe('bg-tracker-B');
    expect(await dbB.placeholder_games.count()).toBe(0);
    expect(await dbB.outbox.count()).toBe(0);
  });
});
