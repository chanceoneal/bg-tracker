import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';

import { App } from './app';
import { routes } from './app.routes';
import { AuthService } from './services/auth.service';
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
        { provide: LogoutService, useValue: { logout: vi.fn() } },
        {
          provide: SyncEngine,
          useValue: { state: signal('synced'), pending: signal(0), lastSyncAt: signal(null), lastError: signal(null) },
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

  for (const url of ['/', '/home', '/nowhere', '/games']) {
    it(`opens ${url} as Games inside the frame when logged in`, async () => {
      authenticated.set(true);
      const el = await open(url);
      expect(TestBed.inject(Router).url).toBe('/games');
      expect(el.querySelector('app-shell main app-games-placeholder')).not.toBeNull();
    });
  }

  it('names the browser tab after the screen, also after leaving the frame', async () => {
    authenticated.set(true);
    await open('/games');
    expect(document.title).toBe('Games');
    await TestBed.inject(Router).navigateByUrl('/login');
    expect(document.title).toBe('Log in');
  });

  it('sends a logged-out visitor to the login screen without the frame', async () => {
    const el = await open('/games');
    expect(TestBed.inject(Router).url).toBe('/login');
    expect(el.querySelector('app-shell')).toBeNull();
  });

  it('loads every screen lazily, to keep the first download small', () => {
    const screens = routes.flatMap(route => route.children ?? [route]).filter(route => route.redirectTo === undefined);
    expect(screens.map(route => route.path)).toEqual(expect.arrayContaining(['login', 'register', 'games']));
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
