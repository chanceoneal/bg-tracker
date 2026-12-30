import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { filter, map } from 'rxjs';

import { Clock } from '../plays/clock';
import { isPaused, isStale, pause, phase, resume } from '../plays/play-times';
import { runningText } from '../plays/play-summary';
import { PlaysService } from '../plays/plays.service';

/** The newest running play, on every screen but its own (its scoresheet does show it while a clock runs), with its clock and Pause or Resume. */
@Component({
  selector: 'app-play-bar',
  imports: [RouterLink],
  template: `
    @if (shown(); as play) {
      <div class="flex items-center gap-2 rounded-xl bg-blue-600 py-1 pr-1 pl-3.5 text-white shadow-lg">
        <a [routerLink]="['/play', play.id]" class="flex min-h-11 min-w-0 flex-1 flex-col justify-center">
          <span class="truncate font-semibold">{{ play.gameName }}@if (more() > 0) {<span class="font-normal opacity-80"> · +{{ more() }} more</span>}</span>
          <span class="text-[13px] tabular-nums opacity-90">{{ running() }}</span>
        </a>
        @if (canPause()) {
          @if (paused()) {
            <button type="button" class="grid size-11 flex-none cursor-pointer place-items-center rounded-lg bg-white/15"
              [attr.aria-label]="'Resume ' + play.gameName" [disabled]="busy()" (click)="toggle(true)">
              <i class="fa-solid fa-play" aria-hidden="true"></i>
            </button>
          } @else {
            <button type="button" class="grid size-11 flex-none cursor-pointer place-items-center rounded-lg bg-white/15"
              [attr.aria-label]="'Pause ' + play.gameName" [disabled]="busy()" (click)="toggle(false)">
              <i class="fa-solid fa-pause" aria-hidden="true"></i>
            </button>
          }
        }
      </div>
    }
  `,
})
export class PlayBarComponent {
  private readonly plays = inject(PlaysService);
  private readonly router = inject(Router);
  private readonly now = inject(Clock).now();
  protected readonly busy = signal(false);

  private readonly url = toSignal(
    this.router.events.pipe(
      filter(event => event instanceof NavigationEnd),
      map(() => this.router.url),
    ),
    { initialValue: this.router.url },
  );
  protected readonly shown = computed(() => {
    const play = this.plays.inProgress()[0];
    if (!play) return null;
    const [own, path] = [`/play/${play.id}`, this.url().split(/[?#]/)[0]];
    if (path === own || path === `${own}/finish`) return null;
    // The scoresheet has no clock of its own.
    const timed = phase(play) === 'setup' || phase(play) === 'game';
    return path === `${own}/scores` && !timed ? null : play;
  });
  protected readonly more = computed(() => this.plays.inProgress().length - 1);
  protected readonly running = computed(() => (this.shown() ? runningText(this.shown()!, this.now()) : ''));
  protected readonly paused = computed(() => (this.shown() ? isPaused(this.shown()!) : false));
  protected readonly canPause = computed(() => {
    const play = this.shown();
    if (!play || isStale(play, this.now())) return false;
    const current = phase(play);
    return current === 'setup' || current === 'game';
  });

  protected async toggle(resuming: boolean): Promise<void> {
    const play = this.shown();
    if (!play || this.busy()) return;
    this.busy.set(true);
    try {
      await this.plays.update(play.id, p => (resuming ? resume(p, new Date()) : pause(p, new Date())));
    } catch {
      // The bar shows the stored state; the play's own screen reports errors.
    } finally {
      this.busy.set(false);
    }
  }
}
