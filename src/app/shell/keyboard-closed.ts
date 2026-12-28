import { DOCUMENT, inject } from '@angular/core';
import { CanActivateChildFn } from '@angular/router';

/** Longest wait for the keyboard, in case the browser never reports it gone. */
const CLOSING_MS = 700;
/** The keyboard hides more of the page than this; a browser's own bars hide less. */
const KEYBOARD_PX = 120;

/**
 * Closes the on-screen keyboard before another screen opens. While it is open, iOS moves the page
 * and everything fixed to it up. Replacing the page and its scroll position in the middle of that
 * can leave the header and the bottom bars up there after the keyboard is gone.
 *
 * As a `canActivateChild` guard it runs after `canDeactivate`, so staying on a screen keeps the
 * keyboard, and not when only the query changes, such as for a search being typed.
 */
export const keyboardClosed: CanActivateChildFn = () => {
  const document = inject(DOCUMENT);
  const viewport = document.defaultView?.visualViewport;
  const isOpen = () => !!viewport && document.documentElement.clientHeight - viewport.height * viewport.scale > KEYBOARD_PX;
  if (!viewport || !isOpen()) return true;
  (document.activeElement as HTMLElement | null)?.blur();
  return new Promise<boolean>(resolve => {
    const done = () => {
      clearTimeout(timer);
      viewport.removeEventListener('resize', check);
      resolve(true);
    };
    const check = () => {
      if (!isOpen()) done();
    };
    const timer = setTimeout(done, CLOSING_MS);
    viewport.addEventListener('resize', check);
    check();
  });
};
