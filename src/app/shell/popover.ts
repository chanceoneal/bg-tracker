import { Directive, ElementRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationStart, Router } from '@angular/router';
import { filter } from 'rxjs';

/**
 * Open state for a button that shows a panel. Closes on Escape, on a press outside the host and on navigation.
 * Use as a host directive; the button carries `aria-expanded`, and the panel takes `PANEL_CLASS`.
 */
@Directive({
  host: {
    '(document:keydown.escape)': 'close()',
    // Not `click`: iPhone Safari doesn't send clicks on plain page areas up to the document.
    '(document:pointerdown)': 'onPointerDown($event)',
  },
})
export class Popover {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  readonly open = signal(false);

  constructor() {
    inject(Router)
      .events.pipe(
        filter(event => event instanceof NavigationStart),
        takeUntilDestroyed(),
      )
      .subscribe(() => this.open.set(false));
  }

  toggle(): void {
    this.open.update(open => !open);
  }

  /** Closes and puts focus back on the button, since the focused item may be going away. */
  close(): void {
    if (!this.open()) return;
    this.open.set(false);
    this.host.querySelector<HTMLElement>('[aria-expanded]')?.focus();
  }

  protected onPointerDown(event: Event): void {
    if (!this.host.contains(event.target as Node)) this.open.set(false);
  }
}

/** Below the top bar on phones; beside the side menu, growing upwards, on computers. */
export const PANEL_CLASS =
  'absolute right-3 top-[54px] z-20 w-[230px] rounded-xl border p-1.5 text-sm shadow-xl ' +
  'border-gray-200 bg-white text-gray-900 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100 ' +
  'nav:bottom-0 nav:left-full nav:right-auto nav:top-auto nav:ml-6';
