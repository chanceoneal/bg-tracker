import { DestroyRef, Injectable, Signal, inject, signal } from '@angular/core';

/**
 * One shared tick for running clocks. It runs only while some screen shows a clock; the clocks
 * themselves are worked out from timestamps, so a tick missed while the phone sleeps costs nothing.
 */
@Injectable({ providedIn: 'root' })
export class Clock {
  private readonly current = signal(new Date());
  private users = 0;
  private timer?: ReturnType<typeof setInterval>;

  /** The current time, ticking once a second until the calling screen is destroyed. Call in an injection context. */
  now(): Signal<Date> {
    this.users++;
    if (this.users === 1) {
      this.current.set(new Date());
      this.timer = setInterval(() => this.current.set(new Date()), 1000);
    }
    inject(DestroyRef).onDestroy(() => {
      this.users--;
      if (this.users === 0) clearInterval(this.timer);
    });
    return this.current.asReadonly();
  }
}
