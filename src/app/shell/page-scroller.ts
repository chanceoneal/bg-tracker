import { DOCUMENT, ViewportScroller } from '@angular/common';
import { Injectable, inject } from '@angular/core';

/**
 * Lets the router reset and restore the scroll position of the frame's `<main>`, which scrolls
 * instead of the window. Screens without the frame, such as login, scroll the window.
 */
@Injectable()
export class PageScroller implements ViewportScroller {
  private readonly document = inject(DOCUMENT);
  private readonly window = this.document.defaultView!;

  getScrollPosition(): [number, number] {
    const main = this.main();
    return main ? [main.scrollLeft, main.scrollTop] : [this.window.scrollX, this.window.scrollY];
  }

  scrollToPosition([left, top]: [number, number], options?: ScrollOptions): void {
    (this.main() ?? this.window).scrollTo({ ...options, left, top });
  }

  scrollToAnchor(anchor: string, options?: ScrollOptions): void {
    this.document.getElementById(anchor)?.scrollIntoView(options);
  }

  setHistoryScrollRestoration(value: 'auto' | 'manual'): void {
    this.window.history.scrollRestoration = value;
  }

  /** Unused: `scroll-padding` on the scrolling element keeps anchors clear of its edges. */
  setOffset(): void {}

  private main(): HTMLElement | null {
    return this.document.querySelector<HTMLElement>('app-shell main');
  }
}
