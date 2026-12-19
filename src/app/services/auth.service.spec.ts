import { ApplicationRef, Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';

import { fakeToken } from '../../testing/tokens';
import { AuthService } from './auth.service';

@Component({ template: '' })
class Blank {}

describe('AuthService', () => {
  let service: AuthService;
  let httpTesting: HttpTestingController;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([{ path: 'games', component: Blank }, { path: 'login', component: Blank }])],
    });
    service = TestBed.inject(AuthService);
    httpTesting = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpTesting.verify());

  it('logs in against the same-origin API', () => {
    service.login({ email: 'a@b.co', password: 'hunter22' });
    const req = httpTesting.expectOne('/api/auth/login');
    expect(req.request.method).toBe('POST');
    req.flush({ token: 't', user: { id: 'u1', email: 'a@b.co', username: 'ann' } });
    expect(localStorage.getItem('token')).toBe('t');
  });

  it('registers, stores the token and goes home', async () => {
    const router = TestBed.inject(Router);
    service.register({ email: 'a@b.co', username: 'ann', password: 'hunter22' });
    const req = httpTesting.expectOne('/api/auth/register');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ email: 'a@b.co', username: 'ann', password: 'hunter22' });
    req.flush({ token: 't2', user: { id: 'u2', email: 'a@b.co' } });
    await TestBed.inject(ApplicationRef).whenStable();
    expect(localStorage.getItem('token')).toBe('t2');
    expect(service.authenticated()).toBe(true);
    expect(router.url).toBe('/games');
  });

  it('shows the server error when registering fails', () => {
    service.register({ email: 'a@b.co', username: 'ann', password: 'hunter22' });
    httpTesting
      .expectOne('/api/auth/register')
      .flush({ error: 'Email already registered' }, { status: 409, statusText: 'Conflict' });
    expect(service.authError()).toBe('Email already registered');
    expect(service.submitting()).toBe(false);
    expect(localStorage.getItem('token')).toBeNull();
  });

  it('treats an expired stored token as authenticated but expired', () => {
    TestBed.resetTestingModule();
    localStorage.setItem('token', fakeToken(Math.floor(Date.now() / 1000) - 60));
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
    const fresh = TestBed.inject(AuthService);
    expect(fresh.authenticated()).toBe(true);
    expect(fresh.sessionExpired()).toBe(true);
  });

  it('treats an unreadable token as expired', () => {
    TestBed.resetTestingModule();
    localStorage.setItem('token', 'garbage');
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
    const fresh = TestBed.inject(AuthService);
    expect(fresh.authenticated()).toBe(true);
    expect(fresh.sessionExpired()).toBe(true);
  });

  it('is not expired with a future exp, until refreshExpiry sees it pass', () => {
    vi.useFakeTimers();
    try {
      TestBed.resetTestingModule();
      vi.setSystemTime(new Date('2026-12-18T10:00:00Z'));
      localStorage.setItem('token', fakeToken(Math.floor(Date.now() / 1000) + 60));
      TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
      const fresh = TestBed.inject(AuthService);
      expect(fresh.sessionExpired()).toBe(false);
      vi.setSystemTime(new Date('2026-12-18T10:05:00Z'));
      fresh.refreshExpiry();
      expect(fresh.sessionExpired()).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('exposes the stored user', () => {
    TestBed.resetTestingModule();
    localStorage.setItem('user', JSON.stringify({ id: 'u1', email: 'a@b.co', username: 'ann' }));
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
    expect(TestBed.inject(AuthService).user()).toEqual({ id: 'u1', email: 'a@b.co', username: 'ann' });
  });

  it('markSessionExpired flags the session', () => {
    expect(service.sessionExpired()).toBe(false);
    service.markSessionExpired();
    expect(service.sessionExpired()).toBe(true);
  });

  it('logging in clears sessionExpired, stores username and goes to /games', async () => {
    const router = TestBed.inject(Router);
    service.markSessionExpired();
    service.login({ email: 'a@b.co', password: 'hunter22' });
    httpTesting
      .expectOne('/api/auth/login')
      .flush({ token: fakeToken(Math.floor(Date.now() / 1000) + 3600), user: { id: 'u1', email: 'a@b.co', username: 'ann' } });
    await TestBed.inject(ApplicationRef).whenStable();
    expect(service.sessionExpired()).toBe(false);
    expect(service.user()?.username).toBe('ann');
    expect(JSON.parse(localStorage.getItem('user')!).username).toBe('ann');
    expect(router.url).toBe('/games');
  });

  it('logout clears token, user and session state and goes to /login', async () => {
    const router = TestBed.inject(Router);
    router.resetConfig([{ path: 'login', component: Blank }]);
    localStorage.setItem('token', 't');
    service.logout();
    await TestBed.inject(ApplicationRef).whenStable();
    expect(localStorage.getItem('token')).toBeNull();
    expect(service.authenticated()).toBe(false);
    expect(service.user()).toBeNull();
    expect(router.url).toBe('/login');
  });

  describe('another tab changes the login', () => {
    const user = { id: 'B', email: 'B@b.co', username: 'B' };

    it('follows a login written by another tab', () => {
      localStorage.setItem('token', fakeToken(Math.floor(Date.now() / 1000) + 3600, { userId: 'B' }));
      localStorage.setItem('user', JSON.stringify(user));
      window.dispatchEvent(new StorageEvent('storage', { key: 'user' }));
      expect(service.user()).toEqual(user);
      expect(service.authenticated()).toBe(true);
      expect(service.sessionExpired()).toBe(false);
      expect(service.tokenUserId()).toBe('B');
    });

    it('follows a logout and goes to /login', async () => {
      localStorage.setItem('token', fakeToken(Math.floor(Date.now() / 1000) + 3600));
      localStorage.setItem('user', JSON.stringify(user));
      window.dispatchEvent(new StorageEvent('storage', { key: 'user' }));
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      window.dispatchEvent(new StorageEvent('storage', { key: 'token' }));
      expect(service.user()).toBeNull();
      expect(service.authenticated()).toBe(false);
      await TestBed.inject(ApplicationRef).whenStable();
      expect(TestBed.inject(Router).url).toBe('/login');
    });

    it('follows localStorage.clear() (key null) and ignores unrelated keys', () => {
      localStorage.setItem('token', fakeToken(Math.floor(Date.now() / 1000) + 3600));
      localStorage.setItem('user', JSON.stringify(user));
      window.dispatchEvent(new StorageEvent('storage', { key: 'other' }));
      expect(service.user()).toBeNull();
      window.dispatchEvent(new StorageEvent('storage', { key: null }));
      expect(service.user()).toEqual(user);
    });

    it('tokenUserId reads the claim from the stored token and is null without one', () => {
      expect(service.tokenUserId()).toBeNull();
      localStorage.setItem('token', fakeToken(Math.floor(Date.now() / 1000) + 3600, { userId: 'Z' }));
      expect(service.tokenUserId()).toBe('Z');
      localStorage.setItem('token', 'garbage');
      expect(service.tokenUserId()).toBeNull();
    });
  });
});
