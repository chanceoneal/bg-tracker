import { DOCUMENT } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SwUpdate, VersionEvent } from '@angular/service-worker';
import { Subject } from 'rxjs';

import { AppUpdate } from './app-update';

describe('AppUpdate', () => {
  let versionUpdates: Subject<VersionEvent>;
  let unrecoverable: Subject<{ type: 'UNRECOVERABLE_STATE'; reason: string }>;
  let checkForUpdate: ReturnType<typeof vi.fn>;
  let visibility: DocumentVisibilityState;

  function setup(isEnabled = true) {
    versionUpdates = new Subject();
    unrecoverable = new Subject();
    checkForUpdate = vi.fn().mockResolvedValue(false);
    visibility = 'visible';
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
    TestBed.configureTestingModule({
      providers: [{ provide: SwUpdate, useValue: { isEnabled, versionUpdates, unrecoverable, checkForUpdate } }],
    });
    const update = TestBed.inject(AppUpdate);
    update.start();
    return update;
  }

  function becomeVisible() {
    visibility = 'visible';
    TestBed.inject(DOCUMENT).dispatchEvent(new Event('visibilitychange'));
  }

  afterEach(() => vi.restoreAllMocks());

  it('is ready once a new version has been downloaded', () => {
    const update = setup();
    expect(update.ready()).toBe(false);
    versionUpdates.next({ type: 'VERSION_DETECTED', version: { hash: 'b' } });
    expect(update.ready()).toBe(false);
    versionUpdates.next({ type: 'VERSION_READY', currentVersion: { hash: 'a' }, latestVersion: { hash: 'b' } });
    expect(update.ready()).toBe(true);
  });

  it('is ready when the cached version can no longer load', () => {
    const update = setup();
    unrecoverable.next({ type: 'UNRECOVERABLE_STATE', reason: 'files gone' });
    expect(update.ready()).toBe(true);
  });

  it('checks for a new version when the app comes back to the screen', () => {
    setup();
    becomeVisible();
    expect(checkForUpdate).toHaveBeenCalledTimes(1);
    visibility = 'hidden';
    TestBed.inject(DOCUMENT).dispatchEvent(new Event('visibilitychange'));
    expect(checkForUpdate).toHaveBeenCalledTimes(1);
  });

  it('ignores a failed check', async () => {
    setup();
    checkForUpdate.mockRejectedValue(new Error('offline'));
    becomeVisible();
    await Promise.resolve();
    expect(checkForUpdate).toHaveBeenCalled();
  });

  it('does nothing without a service worker', () => {
    const update = setup(false);
    becomeVisible();
    versionUpdates.next({ type: 'VERSION_READY', currentVersion: { hash: 'a' }, latestVersion: { hash: 'b' } });
    expect(checkForUpdate).not.toHaveBeenCalled();
    expect(update.ready()).toBe(false);
  });
});
