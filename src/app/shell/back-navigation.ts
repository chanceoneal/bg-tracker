import { Location } from '@angular/common';
import { Injectable, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs';

/**
 * Goes back within the app, never out of it. Each history entry's state keeps its `depth`: how
 * many pages of the app come before it. The state survives a reload, and the router hands it back
 * on Back and Forward.
 */
@Injectable({ providedIn: 'root' })
export class BackNavigation {
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private depth: number | null = null;

  constructor() {
    this.router.events
      .pipe(
        filter(event => event instanceof NavigationEnd),
        takeUntilDestroyed(),
      )
      .subscribe(() => this.stamp());
  }

  /** To the previous page of the app, or to `fallback` when this one was opened directly. */
  back(fallback: string): void {
    if (this.depth) {
      this.location.back();
    } else {
      void this.router.navigateByUrl(fallback, { replaceUrl: true });
    }
  }

  private stamp(): void {
    const state = this.location.getState() as { depth?: unknown } | null;
    if (typeof state?.depth === 'number') {
      this.depth = state.depth;
      return;
    }
    const navigation = this.router.currentNavigation();
    if (this.depth === null || navigation?.trigger === 'popstate') {
      this.depth = 0;
    } else if (!navigation?.extras.replaceUrl) {
      this.depth++;
    }
    this.location.replaceState(this.location.path(true), '', { ...state, depth: this.depth });
  }
}
