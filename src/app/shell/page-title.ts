import { DestroyRef, Injectable, Signal, computed, effect, inject, signal } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { RouterStateSnapshot, TitleStrategy } from '@angular/router';

const APP_NAME = 'BgTracker';

/**
 * The title of the current screen, in the frame's header and on the browser tab: the route's
 * `title`, unless the screen follows one of its own.
 */
@Injectable({ providedIn: 'root' })
export class PageTitle extends TitleStrategy {
  private readonly routeTitle = signal(APP_NAME);
  private readonly followed = signal<Signal<string | null> | null>(null);
  readonly title = computed(() => this.followed()?.() ?? this.routeTitle());

  constructor() {
    super();
    const browserTitle = inject(Title);
    effect(() => browserTitle.setTitle(this.title()));
  }

  /**
   * Shows `title` in place of the route's while it isn't null, until the calling screen is
   * destroyed. Call in the screen's injection context.
   */
  follow(title: Signal<string | null>): void {
    this.followed.set(title);
    inject(DestroyRef).onDestroy(() => {
      // The next screen may already be following its own.
      this.followed.update(current => (current === title ? null : current));
    });
  }

  override updateTitle(snapshot: RouterStateSnapshot): void {
    this.routeTitle.set(this.buildTitle(snapshot) ?? APP_NAME);
  }
}
