import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import Dexie from 'dexie';

import { AuthService } from '../services/auth.service';
import { DbService } from './db.service';
import { SYNC_SCHEDULER, SyncStore } from './sync-store';

@Component({ template: '' })
class Blank {}

describe('SyncStore', () => {
  let dbs: DbService;
  let store: SyncStore;
  const schedule = vi.fn();

  beforeEach(() => {
    localStorage.clear();
    schedule.mockClear();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: 'games', component: Blank }, { path: 'play', component: Blank }]),
        { provide: SYNC_SCHEDULER, useValue: { schedule } },
      ],
    });
    const auth = TestBed.inject(AuthService);
    dbs = TestBed.inject(DbService);
    auth.login({ email: 'A@b.co', password: 'hunter22' });
    TestBed.inject(HttpTestingController)
      .expectOne('/api/auth/login')
      .flush({ token: 't', user: { id: 'A', email: 'A@b.co', username: 'A' } });
    TestBed.tick();
    store = TestBed.inject(SyncStore);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    dbs.db()?.close();
    await Dexie.delete('bg-tracker-A');
  });

  const record = { id: 'p1', name: 'Mine', matchedBggId: null, updatedAt: 'old', createdAt: 'c' };

  it('saves the record and its outbox entry together', async () => {
    await store.upsert('placeholder_games', record);
    const db = dbs.current();
    const saved = await db.placeholder_games.get('p1');
    expect(saved?.name).toBe('Mine');
    expect(saved?.updatedAt).not.toBe('old');
    const outbox = await db.outbox.toArray();
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({
      table: 'placeholder_games',
      op: 'upsert',
      recordId: 'p1',
      record: { id: 'p1', name: 'Mine', matchedBggId: null },
      attempts: 0,
    });
    expect(Object.keys(outbox[0].record).sort()).toEqual(['id', 'matchedBggId', 'name']);
    expect(outbox[0].mutationId).toMatch(/^[0-9a-f-]{36}$/);
    expect(await store.pendingCount()).toBe(1);
  });

  it('queues a field the record lacks as null, so it survives JSON', async () => {
    await store.upsert('placeholder_games', { id: 'p1', name: 'Mine' });
    const [entry] = await dbs.current().outbox.toArray();
    expect(JSON.parse(JSON.stringify(entry.record))).toEqual({ id: 'p1', name: 'Mine', matchedBggId: null });
  });

  it('rolls back both when the transaction fails', async () => {
    vi.spyOn(dbs.current().outbox, 'bulkAdd').mockRejectedValue(new Error('boom'));
    await expect(store.upsert('placeholder_games', record)).rejects.toThrow('boom');
    expect(await dbs.current().placeholder_games.get('p1')).toBeUndefined();
    expect(schedule).not.toHaveBeenCalled();
  });

  it('schedules a sync two seconds after a write', async () => {
    await store.upsert('placeholder_games', record);
    expect(schedule).toHaveBeenCalledWith(2000);
  });

  it('removes the local record and queues a delete', async () => {
    await store.upsert('placeholder_games', record);
    schedule.mockClear();
    await store.remove('placeholder_games', 'p1');
    const db = dbs.current();
    expect(await db.placeholder_games.get('p1')).toBeUndefined();
    const outbox = await db.outbox.orderBy('localSeq').toArray();
    expect(outbox[1]).toMatchObject({ op: 'delete', recordId: 'p1', record: { id: 'p1' } });
    expect(Object.keys(outbox[1].record)).toEqual(['id']);
    expect(schedule).toHaveBeenCalledWith(2000);
  });

  describe('apply', () => {
    const upsert = (id: string) => ({ op: 'upsert' as const, table: 'placeholder_games' as const, record: { ...record, id } });

    it('saves several changes and their outbox entries together, in order', async () => {
      await store.upsert('placeholder_games', record);
      schedule.mockClear();
      await store.apply([upsert('p2'), { op: 'remove', table: 'placeholder_games', id: 'p1' }, upsert('p3')]);
      const db = dbs.current();
      expect((await db.placeholder_games.toArray()).map(p => p.id).sort()).toEqual(['p2', 'p3']);
      const outbox = await db.outbox.orderBy('localSeq').toArray();
      expect(outbox.slice(1).map(e => [e.op, e.recordId])).toEqual([['upsert', 'p2'], ['delete', 'p1'], ['upsert', 'p3']]);
      expect(schedule.mock.calls).toEqual([[2000]]);
    });

    it('rolls everything back when one write fails', async () => {
      await expect(
        store.apply([upsert('p2'), { op: 'upsert', table: 'placeholder_games', record: { id: null as unknown as string } }]),
      ).rejects.toThrow();
      expect(await dbs.current().placeholder_games.count()).toBe(0);
      expect(await store.pendingCount()).toBe(0);
      expect(schedule).not.toHaveBeenCalled();
    });

    it('does nothing for no changes', async () => {
      await store.apply([]);
      expect(await store.pendingCount()).toBe(0);
      expect(schedule).not.toHaveBeenCalled();
    });
  });

  it('lists the IDs of deletes still waiting, for one table', async () => {
    await store.apply([
      { op: 'remove', table: 'collection_entries', id: 'gone' },
      { op: 'upsert', table: 'collection_entries', record: { id: 'kept', bggId: 1, list: 'owned', name: 'A', kind: 'base' } },
      { op: 'remove', table: 'placeholder_games', id: 'other-table' },
    ]);
    expect(await store.pendingDeletes('collection_entries')).toEqual(new Set(['gone']));
  });

  it('exposes the live outbox count', async () => {
    await store.upsert('placeholder_games', record);
    await vi.waitFor(() => {
      TestBed.tick();
      expect(store.pending()).toBe(1);
    });
  });
});
