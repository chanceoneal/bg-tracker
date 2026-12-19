import { Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';

import { AuthService } from '../services/auth.service';
import { SyncEngine } from '../sync/sync-engine';
import { AccountMenuComponent } from './account-menu';
import { SyncStatusComponent } from './sync-status';

/** Bottom tabs on phones and the side menu on computers; later pieces append theirs. */
export const TABS: { path: string; label: string; icon: string }[] = [
  { path: '/games', label: 'Games', icon: 'fa-dice' },
];

/** The frame around every logged-in screen. The header shows the current route's `title`. */
@Component({
  selector: 'app-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, SyncStatusComponent, AccountMenuComponent],
  templateUrl: './shell.html',
})
export class ShellComponent {
  private readonly router = inject(Router);
  protected readonly engine = inject(SyncEngine);
  protected readonly auth = inject(AuthService);
  protected readonly tabs = TABS;

  protected readonly title = toSignal(
    this.router.events.pipe(
      filter(event => event instanceof NavigationEnd),
      map(() => this.routeTitle()),
    ),
    { initialValue: this.routeTitle() },
  );
  protected readonly loginPrompt = computed(() => {
    const pending = this.engine.pending();
    if (pending === 0) return 'Log in to sync';
    return `Log in to sync · ${pending} ${pending === 1 ? 'change' : 'changes'} waiting`;
  });

  private routeTitle(): string {
    let route = this.router.routerState.snapshot.root;
    while (route.firstChild) route = route.firstChild;
    return route.title ?? 'BgTracker';
  }
}
