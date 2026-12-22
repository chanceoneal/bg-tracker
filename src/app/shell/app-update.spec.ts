import { Component, DOCUMENT } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { SwUpdate, VersionEvent } from '@angular/service-worker';
import { Subject } from 'rxjs';

import { AppUpdate } from './app-update';

@Component({ template: '' })
class Blank {}

describe('AppUpdate', () => {
  let versionUpdates: Subject<VersionEvent>;
  let unrecoverable: Subject<{ type: 'UNRECOVERABLE_STATE'; reason: string }>;
  let checkForUpdate: ReturnType<typeof vi.fn>;
  let visibility: DocumentVisibilityState;
  let reload: ReturnType<typeof vi.fn>;

  function setup(isEnabled = true) {
    versionUpdates = new Subject();
    unrecoverable = new Subject();
    checkForUpdate = vi.fn().mockResolvedValue(false);
    visibility = 'visible';
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: '**', component: Blank }]),
        { provide: SwUpdate, useValue: { isEnabled, versionUpdates, unrecoverable, checkForUpdate } },
      ],
    });
    const update = TestBed.inject(AppUpdate);
    reload = vi.spyOn(update, 'reload').mockImplementation(() => undefined);
    update.start();
    return update;
  }

  function becomeVisible() {
    visibility = 'visible';
    TestBed.inject(DOCUMENT).dispatchEvent(new Event('visibilitychange'));
  }

  function leave() {
    visibility = 'hidden';
    TestBed.inject(DOCUMENT).dispatchEvent(new Event('visibilitychange'));
  }

  const versionReady = () =>
    versionUpdates.next({ type: 'VERSION_READY', currentVersion: { hash: 'a' }, latestVersion: { hash: 'b' } });
  const use = (type: string) => document.body.dispatchEvent(new Event(type, { bubbles: true }));

  beforeEach(() => {
    sessionStorage.clear();
    vi.useFakeTimers({ toFake: ['Date'] });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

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

  it('reloads by itself when a new version is ready while the app opens', () => {
    setup();
    vi.setSystemTime(Date.now() + 4_000);
    versionReady();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('only offers the reload once the app has been open for a while', () => {
    const update = setup();
    vi.setSystemTime(Date.now() + 11_000);
    versionReady();
    expect(reload).not.toHaveBeenCalled();
    expect(update.ready()).toBe(true);
  });

  for (const type of ['click', 'keydown', 'input']) {
    it(`only offers the reload after a ${type}`, () => {
      const update = setup();
      use(type);
      versionReady();
      expect(reload).not.toHaveBeenCalled();
      expect(update.ready()).toBe(true);
    });
  }

  it('does not reload under someone who has just moved to another screen', async () => {
    setup();
    use('click');
    await TestBed.inject(Router).navigateByUrl('/games');
    versionReady();
    expect(reload).not.toHaveBeenCalled();
  });

  it('takes a waiting version when the app comes back to an untouched screen', async () => {
    setup();
    use('click');
    await TestBed.inject(Router).navigateByUrl('/games');
    versionReady();
    leave();
    expect(reload).not.toHaveBeenCalled();
    becomeVisible();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('does not reload on return from the camera or to typed text', async () => {
    setup();
    await TestBed.inject(Router).navigateByUrl('/play/1');
    use('click');
    leave();
    becomeVisible();
    versionReady();
    await TestBed.inject(Router).navigateByUrl('/play/1?q=a');
    leave();
    becomeVisible();
    expect(reload).not.toHaveBeenCalled();
  });

  it('does not reload while the app is off the screen', () => {
    setup();
    leave();
    versionReady();
    expect(reload).not.toHaveBeenCalled();
  });

  it('does not reload by itself twice in a row', () => {
    setup();
    versionReady();
    versionReady();
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
