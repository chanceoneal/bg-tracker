import { Component, Injector, inject, input, signal } from '@angular/core';
import { Router } from '@angular/router';

import { PlayGame, PlaysService } from './plays.service';

/** Starts a play of a game and opens it. */
@Component({
  selector: 'app-log-play-button',
  template: `
    <button type="button" [disabled]="busy()" (click)="start()" [attr.aria-label]="compact() ? 'Log a play of ' + name() : null"
      [class]="compact()
        ? 'grid size-11 cursor-pointer place-items-center text-blue-600 dark:text-blue-400'
        : 'flex min-h-11 cursor-pointer items-center gap-2 rounded-xl bg-blue-600 px-4 font-semibold text-white hover:bg-blue-700 disabled:opacity-50'">
      <i class="fa-solid fa-play" aria-hidden="true"></i>
      @if (!compact()) { Log a play }
    </button>
    @if (failed()) {
      <p class="mt-1 text-[13px] text-red-600 dark:text-red-400" role="alert">The play couldn’t be started. Try again.</p>
    }
  `,
})
export class LogPlayButtonComponent {
  // Looked up on tap, so pages showing the button don't read every play.
  private readonly injector = inject(Injector);
  private readonly router = inject(Router);
  readonly game = input.required<PlayGame>();
  readonly name = input.required<string>();
  /** An icon button, for rows. */
  readonly compact = input(false);
  protected readonly busy = signal(false);
  protected readonly failed = signal(false);

  protected async start(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.failed.set(false);
    try {
      const id = await this.injector.get(PlaysService).start(this.game(), this.name());
      await this.router.navigate(['/play', id]);
    } catch {
      this.failed.set(true);
    } finally {
      this.busy.set(false);
    }
  }
}
