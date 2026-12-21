import { DOCUMENT, Injectable, inject, signal } from '@angular/core';
import { SwUpdate } from '@angular/service-worker';
import { filter } from 'rxjs';

/**
 * Tells the shell when a newer app version is waiting. The service worker keeps serving the version
 * it has until every tab of the app closes, which an installed app on a phone rarely does, so the
 * shell offers a reload instead. Phones resume the app without loading a page, so it also checks for
 * a new version each time the app comes back to the screen.
 */
@Injectable({ providedIn: 'root' })
export class AppUpdate {
  /** Missing where nothing provides the service worker, as in tests that render the whole app. */
  private readonly sw = inject(SwUpdate, { optional: true });
  private readonly document = inject(DOCUMENT);
  private readonly readySignal = signal(false);
  readonly ready = this.readySignal.asReadonly();

  start(): void {
    const sw = this.sw;
    if (!sw?.isEnabled) return;
    sw.versionUpdates
      .pipe(filter(event => event.type === 'VERSION_READY'))
      .subscribe(() => this.readySignal.set(true));
    // The cached version lost files it needs; only a reload brings in a working one.
    sw.unrecoverable.subscribe(() => this.readySignal.set(true));
    this.document.addEventListener('visibilitychange', () => {
      if (this.document.visibilityState !== 'visible') return;
      // Offline or a server hiccup: the next return to the screen tries again.
      sw.checkForUpdate().catch(() => undefined);
    });
  }

  reload(): void {
    this.document.location.reload();
  }
}
