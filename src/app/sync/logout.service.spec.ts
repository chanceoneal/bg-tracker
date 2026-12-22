import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import Dexie from 'dexie';

import { answerNights } from '../../testing/nights';
import { fakeToken } from '../../testing/tokens';
import { AuthService } from '../services/auth.service';
import { DbService } from './db.service';
import { LogoutService } from './logout.service';
import { SyncEngine } from './sync-engine';

@Component({ template: '' })
class Blank {}

describe('LogoutService', () => {
  let logout: LogoutService;
  let dbs: DbService;
  let auth: AuthService;
  let engine: SyncEngine;

  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('token', fakeToken(Math.floor(Date.now() / 1000) + 3600));
    localStorage.setItem('user', JSON.stringify({ id: 'A', email: 'A@b.co', username: 'A' }));
    TestBed.configureTestingModule({
      providers: [provideHttpClient(withInterceptors([answerNights])), provideHttpClientTesting(), provideRouter([{ path: 'login', component: Blank }])],
    });
    logout = TestBed.inject(LogoutService);
    dbs = TestBed.inject(DbService);
    auth = TestBed.inject(AuthService);
    engine = TestBed.inject(SyncEngine);
    TestBed.inject(HttpTestingController);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    dbs.db()?.close();
    await Dexie.delete('bg-tracker-A');
    localStorage.clear();
  });

  async function queue(count: number) {
    const db = dbs.current();
    await db.outbox.bulkAdd(
      Array.from({ length: count }, (_, i) => ({
        mutationId: `m${i}`,
        table: 'placeholder_games' as const,
        op: 'upsert' as const,
        recordId: `p${i}`,
        record: { id: `p${i}`, name: 'x', matchedBggId: null, updatedAt: 'x' },
        attempts: 0,
      })),
    );
  }

  it('warns before logging out with pending changes and keeps everything if cancelled', async () => {
    await queue(3);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const stop = vi.spyOn(engine, 'stop');

    expect(await logout.logout()).toBe(false);

    expect(confirm).toHaveBeenCalledWith("3 changes haven't synced and will be lost.");
    expect(stop).not.toHaveBeenCalled();
    expect(await Dexie.exists('bg-tracker-A')).toBe(true);
    expect(await dbs.current().outbox.count()).toBe(3);
    expect(localStorage.getItem('token')).not.toBeNull();
    expect(auth.user()).not.toBeNull();
  });

  it('counts photos the server has not received', async () => {
    await queue(1);
    await dbs.current().photoUploads.bulkAdd([{ id: 'f1', addedAt: 1, attempts: 0 }, { id: 'f2', addedAt: 2, attempts: 0 }]);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await logout.logout();
    expect(confirm).toHaveBeenCalledWith("3 changes haven't synced and will be lost.");
  });

  it('uses the singular for one pending change', async () => {
    await queue(1);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await logout.logout();
    expect(confirm).toHaveBeenCalledWith("1 change hasn't synced and will be lost.");
  });

  it('deletes the database and logs out when confirmed', async () => {
    await queue(2);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const stop = vi.spyOn(engine, 'stop');

    expect(await logout.logout()).toBe(true);

    expect(stop).toHaveBeenCalled();
    expect(await Dexie.exists('bg-tracker-A')).toBe(false);
    expect(localStorage.getItem('token')).toBeNull();
    expect(auth.user()).toBeNull();
    expect(TestBed.inject(Router).url).toBe('/login');
  });

  it('logs out without asking when nothing is pending', async () => {
    await dbs.current().meta.put({ key: 'cursor', value: 1 });
    const confirm = vi.spyOn(window, 'confirm');

    expect(await logout.logout()).toBe(true);

    expect(confirm).not.toHaveBeenCalled();
    expect(await Dexie.exists('bg-tracker-A')).toBe(false);
    expect(localStorage.getItem('token')).toBeNull();
  });

  it('stops the engine before deleting the database, and deletes before logging out', async () => {
    const order: string[] = [];
    vi.spyOn(engine, 'stop').mockImplementation(() => void order.push('stop'));
    vi.spyOn(dbs, 'deleteCurrent').mockImplementation(async () => void order.push('delete'));
    vi.spyOn(auth, 'logout').mockImplementation(() => void order.push('logout'));
    dbs.current();
    await logout.logout();
    expect(order).toEqual(['stop', 'delete', 'logout']);
  });

  const UNSURE = "Changes that haven't synced may be lost.";

  it('asks with a general warning when the waiting changes cannot be counted', async () => {
    await queue(1);
    const count = vi.spyOn(dbs.current().outbox, 'count').mockRejectedValue(new Error('broken'));
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);

    expect(await logout.logout()).toBe(false);
    expect(confirm).toHaveBeenCalledWith(UNSURE);
    count.mockRestore();
    expect(await dbs.current().outbox.count()).toBe(1);
    expect(auth.user()).not.toBeNull();

    vi.spyOn(dbs.current().outbox, 'count').mockRejectedValue(new Error('broken'));
    confirm.mockReturnValue(true);
    expect(await logout.logout()).toBe(true);
    expect(await Dexie.exists('bg-tracker-A')).toBe(false);
    expect(auth.user()).toBeNull();
  });

  it('logs out and says so when the device copy cannot be deleted', async () => {
    vi.spyOn(dbs.current(), 'delete').mockRejectedValue(new Error('broken'));

    expect(await logout.logout()).toBe(true);

    expect(localStorage.getItem('token')).toBeNull();
    expect(auth.user()).toBeNull();
    expect(logout.deletionFailed()).toBe(true);
  });

  it('does not report a failed deletion when it worked', async () => {
    dbs.current();
    await logout.logout();
    expect(logout.deletionFailed()).toBe(false);
  });

  it('does not wait forever for a database that never answers', async () => {
    const never = () => new Promise<never>(() => {});
    vi.spyOn(dbs.current().outbox, 'count').mockImplementation(never as never);
    vi.spyOn(dbs.current(), 'delete').mockImplementation(never as never);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const done = logout.logout();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(await done).toBe(true);
    } finally {
      vi.useRealTimers();
    }
    expect(confirm).toHaveBeenCalledWith(UNSURE);
    expect(auth.user()).toBeNull();
    expect(logout.deletionFailed()).toBe(true);
  });
});
