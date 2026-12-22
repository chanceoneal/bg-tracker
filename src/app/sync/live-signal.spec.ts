import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import Dexie from 'dexie';

import { AuthService } from '../services/auth.service';
import { DbService } from './db.service';
import { liveSignal } from './live-signal';

@Component({ template: '' })
class Blank {}

async function until(check: () => boolean) {
  for (let i = 0; i < 100 && !check(); i++) {
    await new Promise(r => setTimeout(r, 10));
    TestBed.tick();
  }
  expect(check()).toBe(true);
}

describe('liveSignal', () => {
  let dbs: DbService;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([{ path: 'games', component: Blank }, { path: 'play', component: Blank }, { path: 'login', component: Blank }])],
    });
    dbs = TestBed.inject(DbService);
  });

  afterEach(async () => {
    dbs.db()?.close();
    await Dexie.delete('bg-tracker-L1');
    await Dexie.delete('bg-tracker-L2');
  });

  function loginAs(id: string) {
    TestBed.inject(AuthService).login({ email: `${id}@b.co`, password: 'hunter22' });
    TestBed.inject(HttpTestingController)
      .expectOne('/api/auth/login')
      .flush({ token: 't', user: { id, email: `${id}@b.co`, username: id } });
    TestBed.tick();
  }

  it('updates when the table changes', async () => {
    loginAs('L1');
    const count = TestBed.runInInjectionContext(() => liveSignal(db => db.placeholder_games.count(), 0));
    TestBed.tick();
    await until(() => count() === 0 && dbs.db() !== null);
    await dbs.current().placeholder_games.add({ id: 'p1', name: 'One', matchedBggId: null, updatedAt: 'x' });
    await until(() => count() === 1);
  });

  it('follows the user: other user starts empty, logging out resets to the initial value', async () => {
    loginAs('L1');
    const count = TestBed.runInInjectionContext(() => liveSignal(db => db.placeholder_games.count(), 0));
    TestBed.tick();
    await dbs.current().placeholder_games.add({ id: 'p1', name: 'One', matchedBggId: null, updatedAt: 'x' });
    await until(() => count() === 1);

    loginAs('L2');
    await until(() => count() === 0);

    TestBed.inject(AuthService).logout();
    TestBed.tick();
    expect(dbs.db()).toBeNull();
    expect(count()).toBe(0);
  });
});
