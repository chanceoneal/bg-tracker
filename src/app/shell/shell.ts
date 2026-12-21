import { Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';

import { AuthService } from '../services/auth.service';
import { SyncEngine } from '../sync/sync-engine';
import { AccountMenuComponent } from './account-menu';
import { AppUpdate } from './app-update';
import { BackNavigation } from './back-navigation';
import { PageTitle } from './page-title';
import { PlayBarComponent } from './play-bar';
import { SyncStatusComponent } from './sync-status';

/** Bottom tabs on phones and the side menu on computers; later pieces append theirs. */
export const TABS: { path: string; label: string; icon: string }[] = [
  { path: '/games', label: 'Games', icon: 'fa-dice' },
  { path: '/collection', label: 'Collection', icon: 'fa-layer-group' },
  { path: '/play', label: 'Play', icon: 'fa-play' },
];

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

  private routeBack(): string | null {
    let route = this.router.routerState.snapshot.root;
    while (route.firstChild) route = route.firstChild;
    return route.data['back'] ?? null;
  }
}
