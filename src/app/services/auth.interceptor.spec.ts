import { TestBed } from '@angular/core/testing';
import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';

import { fakeToken } from '../../testing/tokens';
import { AuthService } from './auth.service';
import { authInterceptor } from './auth.interceptor';

describe('authInterceptor', () => {
  let http: HttpClient;
  let httpTesting: HttpTestingController;

  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('token', fakeToken(Math.floor(Date.now() / 1000) + 3600));
    TestBed.configureTestingModule({
      providers: [provideRouter([]), provideHttpClient(withInterceptors([authInterceptor])), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpClient);
    httpTesting = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpTesting.verify());

  it('adds the bearer token to API calls', () => {
    http.get('/api/games').subscribe();
    const req = httpTesting.expectOne('/api/games');
    expect(req.request.headers.get('Authorization')).toBe(`Bearer ${localStorage.getItem('token')}`);
    req.flush([]);
  });

  it('does not add it to login or register', () => {
    http.post('/api/auth/login', {}).subscribe();
    http.post('/api/auth/register', {}).subscribe();
    const login = httpTesting.expectOne('/api/auth/login');
    const register = httpTesting.expectOne('/api/auth/register');
    expect(login.request.headers.has('Authorization')).toBe(false);
    expect(register.request.headers.has('Authorization')).toBe(false);
    login.flush({});
    register.flush({});
  });

  it('does not add it to non-API calls', () => {
    http.get('/img/bgg/x.jpg').subscribe();
    const req = httpTesting.expectOne('/img/bgg/x.jpg');
    expect(req.request.headers.has('Authorization')).toBe(false);
    req.flush('');
  });

  it('marks the session expired on a 401 and rethrows', () => {
    const auth = TestBed.inject(AuthService);
    let status = 0;
    http.get('/api/games').subscribe({ error: e => (status = e.status) });
    httpTesting.expectOne('/api/games').flush({ error: 'Unauthorized' }, { status: 401, statusText: 'Unauthorized' });
    expect(status).toBe(401);
    expect(auth.sessionExpired()).toBe(true);
  });

  it('ignores a 401 from login (wrong password)', () => {
    const auth = TestBed.inject(AuthService);
    http.post('/api/auth/login', {}).subscribe({ error: () => {} });
    httpTesting.expectOne('/api/auth/login').flush({ error: 'bad' }, { status: 401, statusText: 'Unauthorized' });
    expect(auth.sessionExpired()).toBe(false);
  });

  it('leaves the login out of password resets', () => {
    for (const url of ['/api/auth/forgot-password', '/api/auth/reset-password']) {
      http.post(url, {}).subscribe();
      const req = httpTesting.expectOne(url);
      expect(req.request.headers.has('Authorization')).toBe(false);
      req.flush({});
    }
  });

  it('sends every API call, including login and register, past the service worker', () => {
    const urls = ['/api/games', '/api/sync/push', '/api/auth/login', '/api/auth/register', '/api/auth/forgot-password'];
    for (const url of urls) {
      http.post(url, {}).subscribe();
      const req = httpTesting.expectOne(url);
      expect(req.request.headers.get('ngsw-bypass')).toBe('true');
      req.flush({});
    }
  });

  it('leaves non-API calls to the service worker', () => {
    http.get('/img/bgg/x.jpg').subscribe();
    const req = httpTesting.expectOne('/img/bgg/x.jpg');
    expect(req.request.headers.has('ngsw-bypass')).toBe(false);
    req.flush('');
  });

  it('ignores a 401 for a token another tab has since replaced', () => {
    const auth = TestBed.inject(AuthService);
    http.get('/api/games').subscribe({ error: () => {} });
    const req = httpTesting.expectOne('/api/games');
    localStorage.setItem('token', fakeToken(Math.floor(Date.now() / 1000) + 7200, { userId: 'B' }));
    req.flush({ error: 'Unauthorized' }, { status: 401, statusText: 'Unauthorized' });
    expect(auth.sessionExpired()).toBe(false);
  });
});
