import { Component, computed, inject, input, signal } from '@angular/core';

import { Play, TurnTimers } from '../play.types';
import { turnOrder } from '../play-times';
import { hasTurnTimes, removeTurnTimers, setAdmin, setLimit, setLimitPer } from '../play-turns';
import { PlaysService } from '../plays.service';
import { ui } from '../ui';

const MAX_MINUTES = 24 * 60;

/** Time limits per player, whether there is an Admin timer, and removing the turn timers. */
@Component({
  selector: 'app-turn-settings',
  host: { class: 'block' },
  template: `
    @let turns = play().turns!;
    <div [class]="ui.card">
      <p class="px-3.5 pt-3 text-[13px]" [class]="ui.muted">With a limit, a timer counts down and goes on below zero. Without one, it counts up.</p>
      <label [class]="ui.row">
        <span class="flex-1 font-semibold">Limit for everyone</span>
        <input type="number" inputmode="decimal" min="0" step="any" placeholder="None" [class]="ui.input" class="w-24 text-right"
          aria-label="Minutes for everyone" [value]="shared()" (change)="limit(null, $event)" />
        <span [class]="ui.muted">min</span>
      </label>
      @for (player of players(); track player.id) {
        <label [class]="ui.row">
          <span class="min-w-0 flex-1 wrap-anywhere">{{ player.name }}</span>
          <input type="number" inputmode="decimal" min="0" step="any" placeholder="None" [class]="ui.input" class="w-24 text-right"
            [attr.aria-label]="'Minutes for ' + player.name" [value]="minutes(player.id)" (change)="limit(player.id, $event)" />
          <span [class]="ui.muted">min</span>
        </label>
      }
      <div [class]="ui.row" class="flex-wrap" role="group" aria-label="The limit is for">
        <span class="flex-1">The limit is for</span>
        @for (option of pers; track option.value) {
          <button type="button" [class]="ui.chip + ' ' + (turns.limitPer === option.value ? ui.chipOn : ui.chipOff)"
            [attr.aria-pressed]="turns.limitPer === option.value" (click)="setPer(option.value)">{{ option.label }}</button>
        }
      </div>
      <label [class]="ui.row">
        <span class="flex-1">Admin timer<span class="block text-[13px]" [class]="ui.muted">Runs between rounds, or when you tap it</span></span>
        <input type="checkbox" class="size-5" [checked]="turns.admin" (change)="toggleAdmin()" />
      </label>
    </div>
    @if (error()) {
      <p [class]="ui.error" role="alert">{{ error() }}</p>
    }
    <button type="button" [class]="ui.danger" class="w-full" (click)="remove()">Remove turn timers</button>
  `,
})
export class TurnSettingsComponent {
  private readonly plays = inject(PlaysService);
  readonly play = input.required<Play>();
  protected readonly ui = ui;
  protected readonly error = signal('');
  protected readonly pers: { value: TurnTimers['limitPer']; label: string }[] = [
    { value: 'game', label: 'Whole game' },
    { value: 'turn', label: 'Each turn' },
  ];
  protected readonly players = computed(() => turnOrder(this.play()).map(id => this.play().players.find(p => p.id === id)!));
  /** The limit everyone has, or '' when they differ or have none. */
  protected readonly shared = computed(() => {
    const all = new Set(this.players().map(p => this.minutes(p.id)));
    return all.size === 1 ? [...all][0] : '';
  });

  protected minutes(playerId: string): number | '' {
    const seconds = this.play().turns!.limits[playerId];
    return seconds === undefined ? '' : Math.round((seconds / 60) * 100) / 100;
  }

  protected limit(playerId: string | null, event: Event): Promise<void> {
    const field = event.target as HTMLInputElement;
    const text = field.value.trim();
    const seconds = text === '' ? null : Math.round(Number(text) * 60);
    if (field.validity.badInput || (seconds !== null && !(seconds >= 1 && seconds <= MAX_MINUTES * 60))) {
      field.value = `${playerId === null ? this.shared() : this.minutes(playerId)}`;
      this.error.set(`Limits are minutes, more than 0 and at most ${MAX_MINUTES}. Leave it empty for no limit.`);
      return Promise.resolve();
    }
    return this.change(play => setLimit(play, playerId, seconds));
  }

  protected setPer(limitPer: TurnTimers['limitPer']): Promise<void> {
    return this.change(play => setLimitPer(play, limitPer));
  }

  protected toggleAdmin(): Promise<void> {
    return this.change((play, now) => setAdmin(play, !play.turns?.admin, now));
  }

  protected remove(): Promise<void> {
    if (hasTurnTimes(this.play(), new Date()) && !confirm('Remove the turn timers? Everyone’s times will be gone.')) return Promise.resolve();
    return this.change(removeTurnTimers);
  }

  private async change(fn: (play: Play, now: Date) => Play): Promise<void> {
    this.error.set('');
    try {
      await this.plays.update(this.play().id, play => fn(play, new Date()));
    } catch {
      this.error.set('The change couldn’t be saved. Try again.');
    }
  }
}
