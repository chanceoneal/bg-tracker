import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, TitleStrategy, provideRouter } from '@angular/router';

import { App } from './app';
import { routes } from './app.routes';
import { AuthService } from './services/auth.service';
import { PageTitle } from './shell/page-title';
import { LogoutService } from './sync/logout.service';
import { SyncEngine } from './sync/sync-engine';

describe('App', () => {
  const authenticated = signal(false);

  beforeEach(() => {
    localStorage.clear();
    document.documentElement.classList.remove('dark');
    authenticated.set(false);
    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes),
        { provide: TitleStrategy, useExisting: PageTitle },
        {
          provide: AuthService,
          useValue: {
            authenticated,
            user: signal({ id: 'u1', email: 'ann@example.test', username: 'ann' }),
            sessionExpired: signal(false),
            authError: signal(null),
            submitting: signal(false),
            clearError: () => {},
          },
        },
        { provide: LogoutService, useValue: { logout: vi.fn(), deletionFailed: signal(false) } },
        {
          provide: SyncEngine,
          useValue: { state: signal('synced'), pending: signal(0), lastSyncAt: signal(null), lastError: signal(null), rejections: signal([]), dismissRejections: vi.fn() },
        },
      ],
    });
  });

  afterEach(() => {
    localStorage.clear();
    document.documentElement.classList.remove('dark');
  });

  async function open(url: string): Promise<HTMLElement> {
    const fixture = TestBed.createComponent(App);
    await TestBed.inject(Router).navigateByUrl(url);
    await fixture.whenStable();
    return fixture.nativeElement;
  }

  for (const url of ['/login', '/register']) {
    it(`shows ${url} with its own theme toggle and no frame`, async () => {
      const el = await open(url);
      expect(TestBed.inject(Router).url).toBe(url);
      expect(el.querySelector('app-theme-toggle')).not.toBeNull();
      expect(el.querySelector('app-shell')).toBeNull();
    });
  }

  for (const url of ['/', '/home', '/nowhere', '/play']) {
    it(`opens ${url} as Play inside the frame when logged in`, async () => {
      authenticated.set(true);
      const el = await open(url);
      expect(TestBed.inject(Router).url).toBe('/play');
      expect(el.querySelector('app-shell main app-play-tab')).not.toBeNull();
    });
  }

  it('opens /games as Games inside the frame when logged in', async () => {
    authenticated.set(true);
    const el = await open('/games');
    expect(TestBed.inject(Router).url).toBe('/games');
    expect(el.querySelector('app-shell main app-search')).not.toBeNull();
  });

  it('opens a game inside the frame, with Games as the current tab', async () => {
    authenticated.set(true);
    const el = await open('/games/295947');
    expect(TestBed.inject(Router).url).toBe('/games/295947');
    expect(el.querySelector('app-shell main app-game-page')).not.toBeNull();
    expect(el.querySelector('nav a[href="/games"]')!.getAttribute('aria-current')).toBe('page');
  });

  for (const url of ['/games/abc', '/games/0', '/games/-1', '/games/1.5', '/games/1e3', '/games/99999999999999999999']) {
    it(`sends ${url}, which is no game ID, to the games screen`, async () => {
      authenticated.set(true);
      const el = await open(url);
      expect(TestBed.inject(Router).url).toBe('/games');
      expect(el.querySelector('app-game-page')).toBeNull();
    });
  }

  it('leaves placeholder addresses to their own route', async () => {
    authenticated.set(true);
    const el = await open('/games/p/123');
    expect(el.querySelector('app-game-page')).toBeNull();
  });

  it('names the browser tab after the screen, also after leaving the frame', async () => {
    authenticated.set(true);
    await open('/games');
    expect(document.title).toBe('Games');
    await TestBed.inject(Router).navigateByUrl('/login');
    TestBed.tick();
    expect(document.title).toBe('Log in');
  });

  it('sends a logged-out visitor to the login screen without the frame', async () => {
    const el = await open('/games');
    expect(TestBed.inject(Router).url).toBe('/login');
    expect(el.querySelector('app-shell')).toBeNull();
  });

  it('loads every screen lazily, to keep the first download small', () => {
    const screens = routes.flatMap(route => route.children ?? [route]).filter(route => route.redirectTo === undefined);
    expect(screens.map(route => route.path)).toEqual(expect.arrayContaining(['login', 'register', 'games', 'games/:bggId']));
    for (const screen of screens) {
      expect(screen.component).toBeUndefined();
      expect(screen.loadComponent).toBeDefined();
    }
  });

  it('applies the saved theme before any screen opens', () => {
    localStorage.setItem('theme', 'dark');
    TestBed.createComponent(App);
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });
});
