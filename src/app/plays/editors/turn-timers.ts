import { CdkDrag, CdkDragDrop, CdkDragHandle, CdkDropList } from '@angular/cdk/drag-drop';
import { Component, computed, inject, input, linkedSignal, signal } from '@angular/core';

import { Clock } from '../clock';
import { Play } from '../play.types';
import { formatSigned, isPaused, isStale, phase, turnOrder } from '../play-times';
import { addTurnTimers, adminSeconds, endTurn, movePlayer, playerClock, switchTo, switchToAdmin, upNow } from '../play-turns';
import { PlaysService } from '../plays.service';
import { ui } from '../ui';
import { TurnSettingsComponent } from './turn-settings';

/**
 * The turn timers of a play under way or about to start: whose turn it is, End turn, and the turn order.
 * What is put inside it shows between the two.
 */
@Component({
  selector: 'app-turn-timers',
  imports: [CdkDropList, CdkDrag, CdkDragHandle, TurnSettingsComponent],
  host: { class: 'block' },
  template: `
    @if (play().turns; as turns) {
      @if (playing()) {
        <div class="rounded-[14px] border px-4 pt-4 pb-4 text-center" [class]="ui.card">
          <p class="font-semibold wrap-anywhere">{{ title() }}</p>
          @if (turns.clock) {
            <p class="my-1 text-6xl font-extrabold tabular-nums" [class.opacity-50]="paused()" [class.text-red-600]="big().over"
              [class.dark:text-red-400]="big().over" role="timer" [attr.aria-label]="bigLabel()">{{ signed(big().shown) }}</p>
          }
          @if (!play().round?.over) {
            @if (turns.clock === 'player') {
              <button type="button" [class]="ui.primary" class="mt-3 min-h-16 text-lg" [disabled]="busy() || stale()" (click)="act(endTurn)">End turn</button>
              @if (order().length > 1) { <p class="mt-2 text-[13px] wrap-anywhere" [class]="ui.muted">Next: {{ nextName() }}</p> }
            } @else {
              <button type="button" [class]="ui.primary" class="mt-3 min-h-16 text-lg" [disabled]="busy() || stale()" (click)="switchPlayer(up())">
                {{ turns.player ? 'Back to ' : 'Start ' }}{{ nameOf(up()) }}’s turn
              </button>
            }
          }
        </div>
      }

      <ng-content />
      <h2 [class]="ui.heading">Turn order</h2>
      <div [class]="ui.card">
        <ol cdkDropList cdkDropListLockAxis="y" aria-label="Turn order" (cdkDropListDropped)="drop($event)">
          @for (id of order(); track id; let i = $index, first = $first, last = $last) {
            @let clock = clocks().get(id)!;
            @let current = playing() && turns.player === id && !play().round?.over;
            <li cdkDrag class="flex min-h-14 items-center border-b border-gray-200 pr-1 dark:border-gray-700"
              [class]="current ? 'bg-blue-50 dark:bg-blue-950' : 'bg-white dark:bg-gray-800'" [class.rounded-t-[13px]]="first"
              [attr.aria-current]="current ? 'true' : null">
              <span cdkDragHandle class="grid h-14 w-11 flex-none cursor-grab touch-none place-items-center" [class]="ui.muted" aria-hidden="true">
                <i class="fa-solid fa-grip-vertical"></i>
              </span>
              @if (playing() && !play().round?.over) {
                <button type="button" class="min-h-11 min-w-0 flex-1 cursor-pointer text-left font-semibold wrap-anywhere" [disabled]="busy() || stale()"
                  [attr.aria-label]="'Switch to ' + nameOf(id) + '’s timer'" (click)="switchPlayer(id)">{{ nameOf(id) }}</button>
              } @else {
                <span class="min-w-0 flex-1 font-semibold wrap-anywhere">{{ nameOf(id) }}</span>
              }
              <span class="flex-none px-1 text-right tabular-nums" [class.text-red-600]="clock.over" [class.dark:text-red-400]="clock.over">
                {{ signed(clock.shown) }}
                @if (clock.countsDown && clock.total > 0) { <span class="block text-xs" [class]="ui.muted">used {{ signed(clock.total) }}</span> }
              </span>
              <button type="button" [class]="arrow" [disabled]="busy() || first" [attr.aria-label]="'Move ' + nameOf(id) + ' up'" (click)="move(id, i - 1)">
                <i class="fa-solid fa-arrow-up" aria-hidden="true"></i>
              </button>
              <button type="button" [class]="arrow" [disabled]="busy() || last" [attr.aria-label]="'Move ' + nameOf(id) + ' down'" (click)="move(id, i + 1)">
                <i class="fa-solid fa-arrow-down" aria-hidden="true"></i>
              </button>
            </li>
          }
        </ol>
        @if (turns.admin) {
          <div class="flex min-h-14 items-center rounded-b-[13px] pr-3.5" [class]="turns.clock === 'admin' ? 'bg-blue-50 dark:bg-blue-950' : ''">
            <span class="grid w-11 flex-none place-items-center" [class]="ui.muted" aria-hidden="true"><i class="fa-solid fa-list-check"></i></span>
            @if (playing()) {
              <button type="button" class="min-h-11 min-w-0 flex-1 cursor-pointer text-left font-semibold" aria-label="Switch to the Admin timer"
                [disabled]="busy() || stale()" (click)="act(switchToAdmin)">Admin</button>
            } @else {
              <span class="flex-1 font-semibold">Admin</span>
            }
            <span class="tabular-nums">{{ signed(admin()) }}</span>
          </div>
        }
      </div>
      <button type="button" [class]="ui.quiet" [attr.aria-expanded]="settings()" (click)="settings.set(!settings())">
        {{ settings() ? 'Done with timer settings' : 'Time limits and timer settings' }}
      </button>
      @if (settings()) {
        <app-turn-settings [play]="play()" />
      }
    } @else {
      <button type="button" [class]="ui.secondary" class="w-full" [disabled]="busy()" (click)="act(addTurnTimers)">
        <i class="fa-solid fa-hourglass-half" aria-hidden="true"></i>Add turn timers
      </button>
    }
    @if (error()) {
      <p [class]="ui.error" role="alert">{{ error() }}</p>
    }
  `,
})
export class TurnTimersComponent {
  private readonly plays = inject(PlaysService);
  private readonly now = inject(Clock).now();
  readonly play = input.required<Play>();
  protected readonly ui = ui;
  protected readonly arrow = 'grid size-11 flex-none cursor-pointer place-items-center text-gray-500 disabled:cursor-default disabled:opacity-30 dark:text-gray-400';
  protected readonly signed = formatSigned;
  protected readonly addTurnTimers = addTurnTimers;
  protected readonly endTurn = endTurn;
  protected readonly switchToAdmin = switchToAdmin;
  protected readonly settings = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal('');

  protected readonly playing = computed(() => phase(this.play()) === 'game');
  protected readonly paused = computed(() => isPaused(this.play()));
  protected readonly stale = computed(() => isStale(this.play(), this.now()));
  /** Changed right on a drop, so the row doesn't jump back until the play is saved. */
  protected readonly order = linkedSignal(() => turnOrder(this.play()));
  protected readonly clocks = computed(() => new Map(this.play().players.map(p => [p.id, playerClock(this.play(), p.id, this.now())])));
  protected readonly admin = computed(() => adminSeconds(this.play(), this.now()));
  protected readonly up = computed(() => upNow(this.play()));
  protected readonly nextName = computed(() => {
    const order = this.order();
    return this.nameOf(order[(order.indexOf(this.up()) + 1) % order.length]);
  });
  protected readonly title = computed(() => {
    const { turns, round } = this.play();
    if (turns!.clock === 'admin') return 'Admin';
    if (turns!.clock === 'player') return `${this.nameOf(this.up())}’s turn`;
    return round?.over ? 'Between rounds' : 'No turn is running';
  });
  /** What the running clock shows. */
  protected readonly big = computed(() =>
    this.play().turns!.clock === 'admin' ? { shown: this.admin(), over: false, countsDown: false } : this.clocks().get(this.up())!,
  );
  /** In minutes, so it isn't announced every second. */
  protected readonly bigLabel = computed(() => {
    const { shown, over, countsDown } = this.big();
    const minutes = Math.floor(Math.abs(shown) / 60);
    const unit = minutes === 1 ? 'minute' : 'minutes';
    return `${this.title()}, ${minutes} ${unit}${over ? ' over the limit' : countsDown ? ' left' : ''}${this.paused() ? ', paused' : ''}`;
  });

  protected nameOf(id: string): string {
    return this.play().players.find(p => p.id === id)?.name ?? '';
  }

  protected switchPlayer(id: string): Promise<void> {
    return this.act((play, now) => switchTo(play, id, now));
  }

  protected drop(event: CdkDragDrop<unknown>): Promise<void> {
    return this.move(this.order()[event.previousIndex], event.currentIndex);
  }

  protected async move(id: string, index: number): Promise<void> {
    if (this.busy()) return;
    const order = this.order().filter(other => other !== id);
    order.splice(index, 0, id);
    this.order.set(order);
    await this.act(play => movePlayer(play, id, index));
    if (this.error()) this.order.set(turnOrder(this.play()));
  }

  protected async act(change: (play: Play, now: Date) => Play): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      await this.plays.update(this.play().id, play => change(play, new Date()));
    } catch {
      this.error.set('That couldn’t be saved. Try again.');
    } finally {
      this.busy.set(false);
    }
  }
}
