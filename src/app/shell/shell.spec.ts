import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import { AuthService, User } from '../services/auth.service';
import { LogoutService } from '../sync/logout.service';
import { SyncEngine, SyncState } from '../sync/sync-engine';
import { ShellComponent } from './shell';

@Component({ selector: 'app-fake-page', template: `<p>page content</p>` })
class FakePage {}

describe('ShellComponent', () => {
  const user = signal<User | null>(null);
  const sessionExpired = signal(false);
  const pending = signal(0);
  const state = signal<SyncState>('synced');
  const logout = vi.fn();

  beforeEach(() => {
    localStorage.clear();
    user.set({ id: 'u1', email: 'ann@example.test', username: 'ann' });
    sessionExpired.set(false);
    pending.set(0);
    state.set('synced');
    logout.mockReset().mockResolvedValue(true);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          {
            path: '',
            component: ShellComponent,
            children: [
              { path: 'games', component: FakePage, title: 'Games' },
              { path: 'games/1', component: FakePage, title: 'Game' },
            ],
          },
        ]),
        { provide: AuthService, useValue: { user, sessionExpired } },
        { provide: LogoutService, useValue: { logout } },
        {
          provide: SyncEngine,
          useValue: { state, pending, lastSyncAt: signal(null), lastError: signal(null) },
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

  it('shows a Games tab and the router outlet when logged in', async () => {
    const { el } = await render();
    const tabs = [...el.querySelectorAll<HTMLAnchorElement>('nav a')];
    // One set for phones (bottom tabs) and one for computers (side menu); CSS shows one of them.
    expect(tabs.map(tab => [tab.textContent!.trim(), tab.getAttribute('href'), tab.getAttribute('aria-current')])).toEqual([
      ['Games', '/games', 'page'],
      ['Games', '/games', 'page'],
    ]);
    expect(el.querySelector('main router-outlet')).not.toBeNull();
    expect(el.querySelector('main')!.textContent).toContain('page content');
  });

  it('titles the header after the current route', async () => {
    const { el, settle } = await render();
    expect(el.querySelector('h1')!.textContent!.trim()).toBe('Games');
    await TestBed.inject(Router).navigateByUrl('/games/1');
    await settle();
    expect(el.querySelector('h1')!.textContent!.trim()).toBe('Game');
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
});
