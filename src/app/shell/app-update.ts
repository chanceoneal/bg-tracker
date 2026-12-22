import { DOCUMENT, Injectable, inject, signal } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { SwUpdate } from '@angular/service-worker';
import { filter } from 'rxjs';

/** How long after the app opens, or comes back to the screen, it may still switch versions by itself. */
const OPENING_MS = 10_000;
/** Never reload by itself twice within this time, in case a version keeps announcing itself. */
const RELOAD_GAP_MS = 60_000;
const RELOADED_AT = 'app-update-reloaded-at';

/**
 * Brings in a newer app version. The service worker keeps serving the version it has until every tab
 * of the app closes, which an installed app on a phone rarely does. So the app reloads by itself when
 * a new version is ready while it is opening, and otherwise the shell offers a reload. Phones resume
 * the app without loading a page, so coming back to the screen counts as opening and also checks for
 * a new version.
 *
 * It never reloads by itself on a screen the user has tapped or typed in since arriving there: that
 * could lose text, or a photo the camera is just handing back.
 */
@Injectable({ providedIn: 'root' })
export class AppUpdate {
  /** Missing where nothing provides the service worker, as in tests that render the whole app. */
  private readonly sw = inject(SwUpdate, { optional: true });
  private readonly document = inject(DOCUMENT);
  private readonly router = inject(Router);
  private readonly readySignal = signal(false);
  readonly ready = this.readySignal.asReadonly();

  private openedAt = 0;
  /** The user has done something since the app opened or came back. */
  private inUse = false;
  /** The user has done something on this screen. Outlasts leaving the app; ends on another screen. */
  private touched = false;
  private path = '';

  start(): void {
    const sw = this.sw;
    if (!sw?.isEnabled) return;
    this.openedAt = Date.now();
    for (const type of ['click', 'keydown', 'input']) {
      this.document.addEventListener(type, () => (this.inUse = this.touched = true), { capture: true });
    }
    this.router.events.pipe(filter(event => event instanceof NavigationEnd)).subscribe(event => {
      // A changed query is still the same screen, such as a search being typed.
      const path = event.urlAfterRedirects.split(/[?#]/)[0];
      if (path !== this.path) this.touched = false;
      this.path = path;
    });
    sw.versionUpdates.pipe(filter(event => event.type === 'VERSION_READY')).subscribe(() => {
      this.readySignal.set(true);
      this.reloadIfOpening();
    });
    // The cached version lost files it needs; only a reload brings in a working one.
    sw.unrecoverable.subscribe(() => this.readySignal.set(true));
    this.document.addEventListener('visibilitychange', () => {
      if (this.document.visibilityState !== 'visible') return;
      this.openedAt = Date.now();
      this.inUse = false;
      if (this.ready()) this.reloadIfOpening();
      // Offline or a server hiccup: the next return to the screen tries again.
      sw.checkForUpdate().catch(() => undefined);
    });
  }

  reload(): void {
    this.document.location.reload();
  }

  private reloadIfOpening(): void {
    const now = Date.now();
    if (this.document.visibilityState !== 'visible' || this.inUse || this.touched) return;
    if (now - this.openedAt > OPENING_MS) return;
    if (now - Number(sessionStorage.getItem(RELOADED_AT) ?? 0) < RELOAD_GAP_MS) return;
    sessionStorage.setItem(RELOADED_AT, String(now));
    this.reload();
  }
}
