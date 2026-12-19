import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { Rejection } from '../sync/app-db';
import { SyncEngine, SyncState } from '../sync/sync-engine';
import { SyncStatusComponent, relativeTime } from './sync-status';

describe('SyncStatusComponent', () => {
  const state = signal<SyncState>('synced');
  const pending = signal(0);
  const lastSyncAt = signal<string | null>(null);
  const lastError = signal<string | null>(null);
  const rejections = signal<Rejection[]>([]);
  const dismissRejections = vi.fn();

  beforeEach(() => {
    state.set('synced');
    pending.set(0);
    lastSyncAt.set(null);
    lastError.set(null);
    rejections.set([]);
    dismissRejections.mockReset();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: SyncEngine, useValue: { state, pending, lastSyncAt, lastError, rejections, dismissRejections } },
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

  it('shows the last sync time and the last error in the details', async () => {
    const { el, pill, settle } = await render();
    expect(el.querySelector('[data-popover]')).toBeNull();

    pill.click();
    await settle();
    const details = () => el.querySelector('[data-popover]')!.textContent!.replace(/\s+/g, ' ');
    expect(details()).toContain('Last synced Never');

    lastSyncAt.set(new Date(Date.now() - 2 * 60_000 - 5000).toISOString());
    lastError.set('Sync failed: HTTP 500');
    pending.set(4);
    await settle();
    expect(details()).toContain('Last synced 2 min ago');
    expect(details()).toContain('Waiting to send 4');
    expect(details()).toContain('Sync failed: HTTP 500');

    pill.click();
    await settle();
    expect(el.querySelector('[data-popover]')).toBeNull();
  });

  it('shows every rejected change, and counts them as seen once the details close', async () => {
    const rejection = (id: string) => ({ mutationId: id, message: `Rejected ${id}` });
    rejections.set([rejection('a'), rejection('b')]);
    const { el, pill, settle } = await render();
    expect(dismissRejections).not.toHaveBeenCalled();

    pill.click();
    await settle();
    expect(el.querySelector('[data-popover]')!.textContent).toContain('Rejected a');
    expect(el.querySelector('[data-popover]')!.textContent).toContain('Rejected b');

    rejections.update(all => [...all, rejection('c')]);
    await settle();
    expect(el.querySelector('[data-popover]')!.textContent).toContain('Rejected c');
    expect(dismissRejections).not.toHaveBeenCalled();

    // One that arrives as the details close was never on screen.
    document.dispatchEvent(new Event('pointerdown'));
    rejections.update(all => [...all, rejection('d')]);
    await settle();
    expect(dismissRejections.mock.calls).toEqual([[['a', 'b', 'c']]]);
  });

  it('dismisses nothing when there was nothing to see', async () => {
    const { pill, settle } = await render();
    pill.click();
    await settle();
    pill.click();
    await settle();
    expect(dismissRejections).not.toHaveBeenCalled();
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
