import { Component, DOCUMENT, DestroyRef, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';

import { FriendsService } from '../friends/friends.service';
import { AuthService } from '../services/auth.service';
import { SyncEngine } from '../sync/sync-engine';
import { AccountMenuComponent } from './account-menu';
import { AppUpdate } from './app-update';
import { BackNavigation } from './back-navigation';
import { PageTitle } from './page-title';
import { PlayBarComponent } from './play-bar';
import { SyncStatusComponent } from './sync-status';

/** Bottom tabs on phones and the side menu on computers. */
export const TABS: { path: string; label: string; icon: string }[] = [
  { path: '/games', label: 'Games', icon: 'fa-dice' },
  { path: '/collection', label: 'Collection', icon: 'fa-layer-group' },
  { path: '/play', label: 'Play', icon: 'fa-play' },
  { path: '/friends', label: 'Friends', icon: 'fa-user-group' },
  { path: '/stats', label: 'Stats', icon: 'fa-chart-simple' },
];

/** The keyboard hides more of the window than this; a browser's own bars hide less. */
const KEYBOARD_PX = 120;

/**
 * The frame around every logged-in screen. The header shows the page's title and, for routes with
 * `data.back`, a back arrow.
 */
@Component({
  selector: 'app-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, SyncStatusComponent, AccountMenuComponent, PlayBarComponent],
  templateUrl: './shell.html',
})
export class ShellComponent {
  private readonly router = inject(Router);
  protected readonly engine = inject(SyncEngine);
  protected readonly auth = inject(AuthService);
  protected readonly update = inject(AppUpdate);
  protected readonly tabs = TABS;
  private readonly friends = inject(FriendsService);

  protected readonly title = inject(PageTitle).title;
  protected readonly backNavigation = inject(BackNavigation);
  /** Where the back arrow leads when there is no previous page; null for no arrow. */
  protected readonly backFallback = toSignal(
    this.router.events.pipe(
      filter(event => event instanceof NavigationEnd),
      map(() => this.routeBack()),
    ),
    { initialValue: this.routeBack() },
  );
  protected readonly loginPrompt = computed(() => {
    const pending = this.engine.pending();
    if (pending === 0) return 'Log in to sync';
    return `Log in to sync · ${pending} ${pending === 1 ? 'change' : 'changes'} waiting`;
  });

  /** How many friend requests wait for an answer, on the Friends tab; 0 for none and for other tabs. */
  protected waiting(path: string): number {
    return path === '/friends' ? this.friends.incoming().length : 0;
  }

  constructor() {
    this.undoKeyboardShift();
  }

  /**
   * iOS shifts the window to show a field above the keyboard, and sometimes leaves it shifted once the
   * keyboard is gone. The window has nothing to scroll here, so then it belongs at the top.
   */
  private undoKeyboardShift(): void {
    const document = inject(DOCUMENT);
    const window = document.defaultView!;
    const viewport = window.visualViewport;
    if (!viewport) return;
    const reset = () => {
      const zoomed = viewport.scale !== 1;
      const keyboardOpen = document.documentElement.clientHeight - viewport.height > KEYBOARD_PX;
      if (!zoomed && !keyboardOpen) window.scrollTo(0, 0);
    };
    viewport.addEventListener('resize', reset);
    inject(DestroyRef).onDestroy(() => viewport.removeEventListener('resize', reset));
  }

  private routeBack(): string | null {
    let route = this.router.routerState.snapshot.root;
    while (route.firstChild) route = route.firstChild;
    return route.data['back'] ?? null;
  }
}
