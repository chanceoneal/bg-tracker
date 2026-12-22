import { Component, computed, inject, input, signal } from '@angular/core';

import { ui } from '../plays/ui';
import { listNames } from './night-text';
import { Night } from './night.types';
import { NightsService } from './nights.service';

/**
 * Asks whether to show the user's lists to people at the night who aren't their friends. Until they
 * say yes, those people see nothing. With `settled`, the answer stays on screen and can be changed.
 */
@Component({
  selector: 'app-share-prompt',
  template: `
    @if (strangers().length > 0 && answer() !== undefined) {
      @if (answer() === null) {
        <section class="mb-3 rounded-[14px] border border-blue-300 bg-blue-50 p-3.5 dark:border-blue-500/40 dark:bg-blue-600/10" aria-labelledby="share-question">
          <h2 id="share-question" class="font-bold">Show your games to everyone here?</h2>
          <p class="mt-1 text-[13px] wrap-anywhere">
            {{ names() }} {{ strangers().length === 1 ? 'isn’t your friend' : 'aren’t your friends' }}. They would see your lists and ratings until this game night ends.
          </p>
          <div class="mt-3 flex flex-wrap gap-2">
            <button type="button" [class]="ui.primary" class="flex-1" [disabled]="busy()" (click)="say(true)">Show my games</button>
            <button type="button" [class]="ui.secondary" class="flex-1" [disabled]="busy()" (click)="say(false)">Not now</button>
          </div>
        </section>
      } @else if (settled()) {
        <p class="mt-2 flex flex-wrap items-center gap-x-2 text-[13px]" [class]="ui.muted">
          <span class="min-w-0 flex-1 wrap-anywhere">
            {{ answer() ? 'Your games are shown to everyone here, including ' + names() + '.' : 'Your games aren’t shown to ' + names() + '.' }}
          </span>
          <button type="button" class="min-h-11 cursor-pointer font-semibold text-blue-600 dark:text-blue-400" [disabled]="busy()" (click)="say(!answer())">
            {{ answer() ? 'Stop showing' : 'Show my games' }}
          </button>
        </p>
      }
      @if (error()) {
        <p [class]="ui.error" role="alert">{{ error() }}</p>
      }
    }
  `,
})
export class SharePromptComponent {
  private readonly nights = inject(NightsService);
  readonly night = input.required<Night>();
  readonly settled = input(false);
  protected readonly ui = ui;
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly strangers = computed(() => this.nights.strangers(this.night()));
  protected readonly names = computed(() => listNames(this.strangers().map(p => p.name)));
  protected readonly answer = computed(() => this.nights.me(this.night())?.sharesLists);

  protected async say(yes: boolean): Promise<void> {
    this.busy.set(true);
    this.error.set('');
    try {
      await this.nights.showLists(this.night(), yes);
    } catch {
      this.error.set('Your answer couldn’t be saved. Try again.');
    } finally {
      this.busy.set(false);
    }
  }
}
