import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { SyncEngine, SyncState } from '../sync/sync-engine';
import { SyncStatusComponent, relativeTime } from './sync-status';

describe('SyncStatusComponent', () => {
  const state = signal<SyncState>('synced');
  const pending = signal(0);
  const lastSyncAt = signal<string | null>(null);
  const lastError = signal<string | null>(null);

  beforeEach(() => {
    state.set('synced');
    pending.set(0);
    lastSyncAt.set(null);
    lastError.set(null);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: SyncEngine, useValue: { state, pending, lastSyncAt, lastError } },
      ],
    });
  });

  async function render() {
    const fixture = TestBed.createComponent(SyncStatusComponent);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    return { el, pill: el.querySelector<HTMLButtonElement>('button')!, settle: () => fixture.whenStable() };
  }

  it('shows each sync label', async () => {
    pending.set(3);
    const { pill, settle } = await render();
    const labels: [SyncState, string][] = [
      ['synced', 'Synced'],
      ['syncing', 'Syncing…'],
      ['pending', '3 waiting'],
      ['offline', 'Offline'],
      ['needs-login', 'Log in to sync'],
      ['error', 'Sync problem'],
    ];
    for (const [value, label] of labels) {
      state.set(value);
      await settle();
      expect(pill.textContent!.trim()).toBe(label);
      expect(pill.getAttribute('aria-label')).toBe(`Sync status: ${label}`);
    }
  });

  it('shows the last sync time and rejected change in the details', async () => {
    const { el, pill, settle } = await render();
    expect(el.querySelector('[data-popover]')).toBeNull();

    pill.click();
    await settle();
    const details = () => el.querySelector('[data-popover]')!.textContent!.replace(/\s+/g, ' ');
    expect(details()).toContain('Last synced Never');

    lastSyncAt.set(new Date(Date.now() - 2 * 60_000 - 5000).toISOString());
    lastError.set('placeholder_games change rejected: Name is too long');
    pending.set(4);
    await settle();
    expect(details()).toContain('Last synced 2 min ago');
    expect(details()).toContain('Waiting to send 4');
    expect(details()).toContain('placeholder_games change rejected: Name is too long');

    pill.click();
    await settle();
    expect(el.querySelector('[data-popover]')).toBeNull();
  });
});

describe('relativeTime', () => {
  const now = Date.parse('2026-12-18T12:00:00Z');
  for (const [iso, expected] of [
    [null, 'Never'],
    ['2026-12-18T12:00:20Z', 'Just now'],
    ['2026-12-18T11:59:30Z', 'Just now'],
    ['2026-12-18T11:01:00Z', '59 min ago'],
    ['2026-12-18T11:00:00Z', '1 hour ago'],
    ['2026-12-17T13:00:00Z', '23 hours ago'],
    ['2026-12-17T12:00:00Z', '1 day ago'],
    ['2026-12-08T12:00:00Z', '10 days ago'],
  ] as const) {
    it(`reads ${iso} as "${expected}"`, () => expect(relativeTime(iso, now)).toBe(expected));
  }
});
