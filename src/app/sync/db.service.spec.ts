import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import Dexie from 'dexie';

import { AuthService } from '../services/auth.service';
import { DbService } from './db.service';

@Component({ template: '' })
class Blank {}

describe('DbService', () => {
  let auth: AuthService;
  let dbs: DbService;
  let httpTesting: HttpTestingController;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([{ path: 'games', component: Blank }, { path: 'play', component: Blank }])],
    });
    auth = TestBed.inject(AuthService);
    dbs = TestBed.inject(DbService);
    httpTesting = TestBed.inject(HttpTestingController);
  });

  afterEach(async () => {
    dbs.db()?.close();
    await Dexie.delete('bg-tracker-A');
    await Dexie.delete('bg-tracker-B');
  });

  function loginAs(id: string) {
    auth.login({ email: `${id}@b.co`, password: 'hunter22' });
    httpTesting
      .expectOne('/api/auth/login')
      .flush({ token: 't', user: { id, email: `${id}@b.co`, username: id } });
    TestBed.tick();
  }

  it('has no database while logged out', () => {
    TestBed.tick();
    expect(dbs.db()).toBeNull();
    expect(() => dbs.current()).toThrow('No user database');
  });

  it('opens a separate database per user', async () => {
    loginAs('A');
    expect(dbs.current().name).toBe('bg-tracker-A');
    await dbs.current().placeholder_games.add({ id: 'p1', name: 'Mine', matchedBggId: null, updatedAt: 'x' });

    loginAs('B');
    expect(dbs.current().name).toBe('bg-tracker-B');
    expect(await dbs.current().placeholder_games.count()).toBe(0);

    loginAs('A');
    expect(await dbs.current().placeholder_games.count()).toBe(1);
  });

  it('deleteCurrent removes the database', async () => {
    loginAs('A');
    await dbs.current().placeholder_games.add({ id: 'p1', name: 'Mine', matchedBggId: null, updatedAt: 'x' });
    await dbs.deleteCurrent();
    expect(dbs.db()).toBeNull();
    expect(await Dexie.exists('bg-tracker-A')).toBe(false);
  });

  it('does not reopen a deleted database while the same user stays logged in', async () => {
    loginAs('A');
    await dbs.current().placeholder_games.add({ id: 'p1', name: 'Mine', matchedBggId: null, updatedAt: 'x' });
    await dbs.deleteCurrent();
    TestBed.tick();
    expect(dbs.db()).toBeNull();
    expect(await Dexie.exists('bg-tracker-A')).toBe(false);
  });

  it('returns the new user\'s database immediately after login and after a switch, without a tick', () => {
    auth.login({ email: 'A@b.co', password: 'hunter22' });
    httpTesting
      .expectOne('/api/auth/login')
      .flush({ token: 't', user: { id: 'A', email: 'A@b.co', username: 'A' } });
    expect(dbs.current().name).toBe('bg-tracker-A');

    auth.login({ email: 'B@b.co', password: 'hunter22' });
    httpTesting
      .expectOne('/api/auth/login')
      .flush({ token: 't', user: { id: 'B', email: 'B@b.co', username: 'B' } });
    expect(dbs.current().name).toBe('bg-tracker-B');
  });
});
