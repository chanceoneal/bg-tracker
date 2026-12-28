import { Component, computed, inject, input, signal } from '@angular/core';

import { Play } from '../play.types';
import { addToClock, isStale, phase, setClock, setSetupMinutes, setupSeconds } from '../play-times';
import { PlaysService } from '../plays.service';
import { ui } from '../ui';

const MAX_MINUTES = 24 * 60 - 1;
const RANGE = `Times are whole minutes from 0 to ${MAX_MINUTES}.`;
const TOO_LONG = 'A play can’t run for more than 24 hours.';

/** Corrects the clock of a running play, which keeps running or stays paused. */
@Component({
  selector: 'app-clock-editor',
  template: `
    <div [class]="ui.card">
      <div class="border-b border-gray-200 px-3.5 py-3 dark:border-gray-700">
        <div class="grid grid-cols-4 gap-2" role="group" [attr.aria-label]="'Change ' + what() + ' time'">
          @for (step of steps; track step) {
            <button type="button" [class]="ui.chip + ' justify-center ' + ui.chipOff" [disabled]="busy()" (click)="add(step)"
              [attr.aria-label]="(step < 0 ? 'Take off ' : 'Add ') + size(step) + (size(step) === 1 ? ' minute' : ' minutes')">
              {{ step < 0 ? '−' : '+' }}{{ size(step) }}
            </button>
          }
        </div>
      </div>
      <form [class]="ui.row" (submit)="set($event, field)">
        <label class="flex-1" for="clock-minutes">Set {{ what() }} to</label>
        <input #field id="clock-minutes" type="number" inputmode="numeric" min="0" [max]="max" [class]="ui.input" class="w-20 text-right" />
        <span [class]="ui.muted">min</span>
        <button type="submit" [class]="ui.secondary" [disabled]="busy()">Set</button>
      </form>
      @if (phase() === 'game') {
        <label [class]="ui.row">
          <span class="flex-1">Setup took</span>
          <input type="number" inputmode="numeric" min="0" [max]="max" placeholder="—" [class]="ui.input" class="w-20 text-right"
            aria-label="Setup minutes" [value]="setup() ?? ''" (change)="setSetup($event)" />
          <span [class]="ui.muted">min</span>
        </label>
      }
    </div>
    @if (error()) {
      <p [class]="ui.error" role="alert">{{ error() }}</p>
    }
  `,
})
export class ClockEditorComponent {
  private readonly plays = inject(PlaysService);
  readonly play = input.required<Play>();
  protected readonly ui = ui;
  protected readonly max = MAX_MINUTES;
  protected readonly steps = [-5, -1, 1, 5];
  protected readonly size = Math.abs;
  protected readonly busy = signal(false);
  protected readonly error = signal('');

  protected readonly phase = computed(() => phase(this.play()));
  protected readonly what = computed(() => (this.phase() === 'setup' ? 'setup' : 'game'));
  protected readonly setup = computed(() => {
    const seconds = setupSeconds(this.play(), new Date());
    return seconds === null ? null : Math.round(seconds / 60);
  });

  protected add(minutes: number): Promise<boolean> {
    return this.change((play, now) => addToClock(play, minutes * 60, now));
  }

  protected async set(event: Event, field: HTMLInputElement): Promise<void> {
    event.preventDefault();
    const minutes = read(field);
    if (minutes === null || minutes === undefined) return this.error.set(RANGE);
    if (await this.change((play, now) => setClock(play, minutes * 60, now))) field.value = '';
  }

  protected async setSetup(event: Event): Promise<void> {
    const field = event.target as HTMLInputElement;
    const minutes = read(field);
    if (minutes === undefined) return this.error.set(RANGE);
    if (!(await this.change((play, now) => setSetupMinutes(play, minutes, now)))) field.value = `${this.setup() ?? ''}`;
  }

  /** Whether the change was saved. */
  private async change(fn: (play: Play, now: Date) => Play): Promise<boolean> {
    if (this.busy()) return false;
    this.busy.set(true);
    this.error.set('');
    try {
      let tooLong = false;
      await this.plays.update(this.play().id, play => {
        const now = new Date();
        const next = fn(play, now);
        // Clocks stop 24 hours after the start, so a longer time would not show as typed.
        tooLong = next !== play && isStale(next, now);
        return tooLong ? play : next;
      });
      if (tooLong) this.error.set(TOO_LONG);
      return !tooLong;
    } catch {
      this.error.set('The change couldn’t be saved. Try again.');
      return false;
    } finally {
      this.busy.set(false);
    }
  }
}

/** Whole minutes, null for an empty field, or undefined for anything else. */
function read(field: HTMLInputElement): number | null | undefined {
  if (field.validity.badInput) return undefined;
  const text = field.value.trim();
  if (text === '') return null;
  const value = Number(text);
  return Number.isInteger(value) && value >= 0 && value <= MAX_MINUTES ? value : undefined;
}
