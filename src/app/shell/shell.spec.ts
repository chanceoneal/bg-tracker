import Dexie from 'dexie';
import { Location } from '@angular/common';
import { Component, inject, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, TitleStrategy, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import { AuthService, User } from '../services/auth.service';
import { LogoutService } from '../sync/logout.service';
import { DbService } from '../sync/db.service';
import { SyncEngine, SyncState } from '../sync/sync-engine';
import { AppUpdate } from './app-update';
import { PageTitle } from './page-title';
import { ShellComponent } from './shell';

@Component({ selector: 'app-fake-page', template: `<p>page content</p>` })
class FakePage {}

const gameName = signal<string | null>(null);

@Component({ selector: 'app-fake-game', template: `<p>game content</p>` })
class FakeGame {
  constructor() {
    inject(PageTitle).follow(gameName);
  }
}

describe('ShellComponent', () => {
  const user = signal<User | null>(null);
  const sessionExpired = signal(false);
  const pending = signal(0);
  const state = signal<SyncState>('synced');
  const logout = vi.fn();
  const updateReady = signal(false);
  const reload = vi.fn();

  beforeEach(() => {
    localStorage.clear();
    gameName.set(null);
    user.set({ id: 'u1', email: 'ann@example.test', username: 'ann' });
    sessionExpired.set(false);
    pending.set(0);
    state.set('synced');
    logout.mockReset().mockResolvedValue(true);
    updateReady.set(false);
    reload.mockReset();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          {
            path: '',
            component: ShellComponent,
            children: [
              { path: 'games', component: FakePage, title: 'Games' },
              { path: 'games/p/1', component: FakePage, title: 'Placeholder', data: { back: '/games' } },
              { path: 'games/:bggId', component: FakeGame, title: 'Game', data: { back: '/games' } },
            ],
          },
        ]),
        { provide: TitleStrategy, useExisting: PageTitle },
        { provide: AuthService, useValue: { user, sessionExpired } },
        { provide: LogoutService, useValue: { logout } },
        { provide: AppUpdate, useValue: { ready: updateReady, reload } },
        {
          provide: SyncEngine,
          useValue: { state, pending, lastSyncAt: signal(null), lastError: signal(null), rejections: signal([]), dismissRejections: vi.fn() },
        },
      ],
    });
  });

  afterEach(() => localStorage.clear());

  async function render(url = '/games') {
    const harness = await RouterTestingHarness.create(url);
    const el = harness.fixture.nativeElement as HTMLElement;
    const settle = () => harness.fixture.whenStable();
    return { el, settle };
  }

  async function openAccountMenu() {
    const view = await render();
    const menu = view.el.querySelector<HTMLElement>('header app-account-menu')!;
    const trigger = menu.querySelector<HTMLButtonElement>('button')!;
    trigger.click();
    await view.settle();
    return { ...view, menu, trigger };
  }

  it('shows the tabs and the router outlet when logged in', async () => {
    const { el } = await render();
    const tabs = [...el.querySelectorAll<HTMLAnchorElement>('nav a')];
    // One set for phones (bottom tabs) and one for computers (side menu); CSS shows one of them.
    expect(tabs.map(tab => [tab.textContent!.trim(), tab.getAttribute('href'), tab.getAttribute('aria-current')])).toEqual([
      ['Games', '/games', 'page'],
      ['Collection', '/collection', null],
      ['Play', '/play', null],
      ['Friends', '/friends', null],
      ['Stats', '/stats', null],
      ['Games', '/games', 'page'],
      ['Collection', '/collection', null],
      ['Play', '/play', null],
      ['Friends', '/friends', null],
      ['Stats', '/stats', null],
    ]);
    expect(el.querySelector('main router-outlet')).not.toBeNull();
    expect(el.querySelector('main')!.textContent).toContain('page content');
  });

  it('counts waiting friend requests on the Friends tab', async () => {
    const db = TestBed.inject(DbService).current();
    await db.friend_links.put({ id: 'l1', friendId: 'u2', friendName: 'Bo', status: 'incoming', updatedAt: '' });
    const { el, settle } = await render();
    await vi.waitFor(async () => {
      await settle();
      expect(el.querySelector('nav a[href="/friends"]')!.textContent).toMatch(/1\s*waiting/);
    });
    db.close();
    await Dexie.delete('bg-tracker-u1');
  });

  it('offers a reload once a new version is ready', async () => {
    const { el, settle } = await render();
    const prompt = () => [...el.querySelectorAll<HTMLButtonElement>('header button')].find(b => b.textContent!.includes('new version'));
    expect(prompt()).toBeUndefined();
    updateReady.set(true);
    await settle();
    expect(prompt()!.textContent!.replace(/\s+/g, ' ').trim()).toBe('A new version of BgTracker is ready. Reload');
    prompt()!.click();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('titles the header after the current route', async () => {
    const { el, settle } = await render();
    expect(el.querySelector('h1')!.textContent!.trim()).toBe('Games');
    await TestBed.inject(Router).navigateByUrl('/games/1');
    await settle();
    expect(el.querySelector('h1')!.textContent!.trim()).toBe('Game');
  });

  it("follows a page's own title in the header and the browser tab, without leaking it", async () => {
    const { el, settle } = await render('/games/1');
    const titles = () => [el.querySelector('h1')!.textContent!.trim(), document.title];
    expect(titles()).toEqual(['Game', 'Game']);
    gameName.set('Cascadia');
    await settle();
    expect(titles()).toEqual(['Cascadia', 'Cascadia']);
    await TestBed.inject(Router).navigateByUrl('/games/2');
    await settle();
    expect(titles()).toEqual(['Cascadia', 'Cascadia']);
    await TestBed.inject(Router).navigateByUrl('/games/p/1');
    await settle();
    expect(titles()).toEqual(['Placeholder', 'Placeholder']);
    gameName.set('Azul');
    await settle();
    expect(titles()).toEqual(['Placeholder', 'Placeholder']);
  });

  describe('back arrow', () => {
    async function open(url: string) {
      const view = await render(url);
      const router = TestBed.inject(Router);
      // The app does this when it starts; without it the router doesn't notice Back.
      router.setUpLocationChangeListener();
      await view.settle();
      const arrow = () => view.el.querySelector<HTMLButtonElement>('header button[aria-label="Back"]');
      const go = async (to: string, replaceUrl = false) => {
        await router.navigateByUrl(to, { replaceUrl });
        await view.settle();
      };
      const back = async (expected: string) => {
        arrow()!.click();
        await vi.waitFor(() => expect(router.url).toBe(expected));
        await view.settle();
        expect(TestBed.inject(Location).path()).toBe(expected);
      };
      return { arrow, go, back, settle: view.settle };
    }

    it('shows only on pages that have somewhere to go back to', async () => {
      const { arrow, go } = await open('/games');
      expect(arrow()).toBeNull();
      await go('/games/1');
      expect(arrow()).not.toBeNull();
      await go('/games/p/1');
      expect(arrow()).not.toBeNull();
      await go('/games');
      expect(arrow()).toBeNull();
    });

    it('returns through the pages that were opened, keeping their query', async () => {
      const { go, back } = await open('/games');
      await go('/games?q=casc', true);
      await go('/games/1');
      await go('/games/2');
      await back('/games/1');
      await back('/games?q=casc');
    });

    it('goes to the games screen when the page was opened directly', async () => {
      const { back } = await open('/games/1');
      await back('/games');
    });

    it('still goes to the games screen after returning to a page that was opened directly', async () => {
      const { go, back } = await open('/games/1');
      await go('/games/2');
      await back('/games/1');
      await back('/games');
    });

    it('keeps its place in the history across a reload', async () => {
      const location = TestBed.inject(Location);
      const router = TestBed.inject(Router);
      // What the app left behind before the reload.
      location.replaceState('/games?q=casc', '', { navigationId: 4, depth: 0 });
      location.go('/games/1', '', { navigationId: 5, depth: 1 });
      const harness = await RouterTestingHarness.create();
      router.initialNavigation();
      await vi.waitFor(() => expect(router.url).toBe('/games/1'));
      await harness.fixture.whenStable();
      harness.fixture.nativeElement.querySelector('header button[aria-label="Back"]').click();
      await vi.waitFor(() => expect(router.url).toBe('/games?q=casc'));
    });

    it('does not count a page that replaced the first one', async () => {
      const { go, back } = await open('/games');
      await go('/games/1', true);
      await back('/games');
    });
  });

  it('shows the login banner with the waiting count when the session expired', async () => {
    const { el, settle } = await render();
    expect(el.querySelector('a[href="/login"]')).toBeNull();

    sessionExpired.set(true);
    pending.set(3);
    await settle();
    const banner = el.querySelector('a[href="/login"]')!;
    expect(banner.textContent).toContain('Log in to sync · 3 changes waiting');

    pending.set(1);
    await settle();
    expect(banner.textContent).toContain('Log in to sync · 1 change waiting');

    pending.set(0);
    await settle();
    expect(banner.textContent).toContain('Log in to sync');
    expect(banner.textContent).not.toContain('waiting');
  });

  it('shows the offline banner while offline', async () => {
    const { el, settle } = await render();
    const text = 'Offline. Changes are saved on this device and sync later.';
    expect(el.textContent).not.toContain(text);
    state.set('offline');
    await settle();
    expect(el.querySelector('header')!.textContent).toContain(text);
    state.set('synced');
    await settle();
    expect(el.textContent).not.toContain(text);
  });

  it('shows only the login banner when the session expired while offline', async () => {
    const { el, settle } = await render();
    sessionExpired.set(true);
    state.set('offline');
    await settle();
    expect(el.querySelector('header a[href="/login"]')).not.toBeNull();
    expect(el.textContent).not.toContain('Changes are saved on this device');
  });

  it('shows who is logged in and the theme toggle in the account menu', async () => {
    const { menu } = await openAccountMenu();
    expect(menu.textContent).toContain('ann');
    expect(menu.textContent).toContain('ann@example.test');
    expect(menu.querySelector('app-theme-toggle')).not.toBeNull();
  });

  it('falls back to the email for a user stored without a username', async () => {
    user.set({ id: 'u1', email: 'zed@example.test' } as User);
    const { menu, trigger } = await openAccountMenu();
    expect(trigger.textContent).toContain('Z');
    expect(menu.querySelector('[data-popover]')!.textContent!.match(/zed@example\.test/g)).toHaveLength(1);
  });

  it('logs out from the account menu through LogoutService', async () => {
    const { menu } = await openAccountMenu();
    const button = [...menu.querySelectorAll('button')].find(b => b.textContent!.trim() === 'Log out')!;
    button.click();
    expect(logout).toHaveBeenCalledTimes(1);
  });

  it('closes the account menu on Escape and returns focus to its button', async () => {
    const { menu, trigger, settle } = await openAccountMenu();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    document.body.appendChild(menu.closest('app-shell')!);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await settle();
    expect(menu.querySelector('[data-popover]')).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
  });

  it('closes the account menu on an outside click but not on an inside one', async () => {
    const { el, menu, settle } = await openAccountMenu();
    menu.querySelector('[data-popover]')!.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await settle();
    expect(menu.querySelector('[data-popover]')).not.toBeNull();
    el.querySelector('main')!.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await settle();
    expect(menu.querySelector('[data-popover]')).toBeNull();
  });

  it('closes the account menu on navigation', async () => {
    const { menu, settle } = await openAccountMenu();
    await TestBed.inject(Router).navigateByUrl('/games/1');
    await settle();
    expect(menu.querySelector('[data-popover]')).toBeNull();
  });

  describe('when the keyboard closes', () => {
    let viewport: EventTarget & { height: number; scale: number };
    const scrollTo = vi.fn();

    beforeEach(() => {
      viewport = Object.assign(new EventTarget(), { height: 800, scale: 1 });
      vi.stubGlobal('visualViewport', viewport);
      vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(800);
      vi.spyOn(window, 'scrollTo').mockImplementation(scrollTo);
      scrollTo.mockReset();
    });

    afterEach(() => {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    function resize(height: number, scale = 1) {
      Object.assign(viewport, { height, scale });
      viewport.dispatchEvent(new Event('resize'));
    }

    it('puts a shifted window back, but not while the keyboard is open or the page is zoomed', async () => {
      await render();
      resize(450);
      resize(400, 2);
      expect(scrollTo).not.toHaveBeenCalled();
      resize(800);
      expect(scrollTo).toHaveBeenCalledExactlyOnceWith(0, 0);
    });
  });
});
