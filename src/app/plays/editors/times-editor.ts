import { Component, computed, inject, input, signal } from '@angular/core';

import { Play } from '../play.types';
import { gameSeconds, setGameMinutes, setSetupMinutes, setupSeconds, stopTurns } from '../play-times';
import { PlaysService } from '../plays.service';
import { ui } from '../ui';

const MAX_MINUTES = 24 * 60;

/** Setup and game time in whole minutes, and the date. A time typed here replaces that phase's pauses. */
@Component({
  selector: 'app-times-editor',
  template: `
    <div [class]="ui.card">
      <label [class]="ui.row">
        <span class="flex-1">Setup</span>
        <input type="number" inputmode="numeric" min="0" [max]="max" placeholder="—" [class]="ui.input" class="w-24 text-right"
          aria-label="Setup minutes" [value]="setup() ?? ''" (change)="setSetup($event)" />
        <span [class]="ui.muted">min</span>
      </label>
      <label [class]="ui.row">
        <span class="flex-1">Game</span>
        <input type="number" inputmode="numeric" min="0" [max]="max" placeholder="—" [class]="ui.input" class="w-24 text-right"
          aria-label="Game minutes" [value]="game() ?? ''" (change)="setGame($event)" />
        <span [class]="ui.muted">min</span>
      </label>
      <label [class]="ui.row">
        <span class="flex-1">Date</span>
        <input type="date" [class]="ui.input" aria-label="Date played" [value]="play().playedOn" (change)="setDate($event)" />
      </label>
    </div>
    @if (error()) {
      <p [class]="ui.error" role="alert">{{ error() }}</p>
    }
  `,
})
export class TimesEditorComponent {
  private readonly plays = inject(PlaysService);
  readonly play = input.required<Play>();
  protected readonly ui = ui;
  protected readonly max = MAX_MINUTES;
  protected readonly error = signal('');

  protected readonly setup = computed(() => minutes(setupSeconds(this.play(), new Date())));
  protected readonly game = computed(() => minutes(gameSeconds(this.play(), new Date())));

  protected setSetup(event: Event): Promise<void> {
    return this.setMinutes(event, setSetupMinutes);
  }

  protected setGame(event: Event): Promise<void> {
    // On a game still running, a length ends it.
    return this.setMinutes(event, (play, minutes, savedAt) => setGameMinutes(minutes === null ? play : stopTurns(play, new Date()), minutes, savedAt));
  }

  protected setDate(event: Event): Promise<void> {
    const field = event.target as HTMLInputElement;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(field.value)) {
      field.value = this.play().playedOn;
      return Promise.resolve();
    }
    return this.change(play => ({ ...play, playedOn: field.value }));
  }

  private setMinutes(event: Event, set: (play: Play, minutes: number | null, savedAt: Date) => Play): Promise<void> {
    const field = event.target as HTMLInputElement;
    const text = field.value.trim();
    const value = text === '' ? null : Number(text);
    if (value !== null && (!Number.isInteger(value) || value < 0 || value > MAX_MINUTES)) {
      this.error.set(`Times are whole minutes from 0 to ${MAX_MINUTES}.`);
      return Promise.resolve();
    }
    const savedAt = new Date(this.play().endedAt ?? this.play().updatedAt);
    return this.change(play => set(play, value, savedAt));
  }

  private async change(fn: (play: Play) => Play): Promise<void> {
    this.error.set('');
    try {
      await this.plays.update(this.play().id, fn);
    } catch {
      this.error.set('The change couldn’t be saved. Try again.');
    }
  }
}

const minutes = (seconds: number | null) => (seconds === null ? null : Math.round(seconds / 60));
