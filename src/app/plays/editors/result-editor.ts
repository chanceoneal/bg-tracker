import { Component, computed, inject, input, signal } from '@angular/core';

import { CoopResult, Play } from '../play.types';
import { applyResult, suggestWinners, teamTotals } from '../play-result';
import { PlaysService } from '../plays.service';
import { ui } from '../ui';

/** Who won, stored on each player. The scores only suggest it; a tap changes it. Nobody winning is allowed. */
@Component({
  selector: 'app-result-editor',
  template: `
    <h2 [class]="ui.heading" class="flex items-center gap-2">
      Result
      @if (suggested()) {
        <span class="rounded-full bg-blue-100 px-2 py-0.5 text-[11px] normal-case tracking-normal text-blue-700 dark:bg-blue-600/20 dark:text-blue-400">
          suggested from scores
        </span>
      }
    </h2>
    @switch (play().scoring) {
      @case ('coop') {
        <div class="grid grid-cols-2 gap-2" role="group" aria-label="Result">
          @for (option of coopOptions; track option.value) {
            <button type="button" [class]="ui.chip + ' justify-center ' + (play().coopResult === option.value ? ui.chipOn : ui.chipOff)"
              [attr.aria-pressed]="play().coopResult === option.value" (click)="setCoop(option.value)">{{ option.label }}</button>
          }
        </div>
      }
      @case ('teams') {
        <div class="flex flex-wrap gap-2" role="group" aria-label="Winning teams">
          @for (team of teams(); track team) {
            <button type="button" [class]="ui.chip + ' ' + (teamWon(team) ? ui.chipOn : ui.chipOff)"
              [attr.aria-pressed]="teamWon(team)" (click)="toggleTeam(team)">
              @if (teamWon(team)) { <i class="fa-solid fa-check text-xs" aria-hidden="true"></i> }{{ team }}
            </button>
          }
        </div>
      }
      @default {
        <div class="flex flex-wrap gap-2" role="group" aria-label="Winners">
          @for (player of play().players; track player.id) {
            <button type="button" [class]="ui.chip + ' ' + (player.won ? ui.chipOn : ui.chipOff)"
              [attr.aria-pressed]="player.won" (click)="toggle(player.id)">
              @if (player.won) { <i class="fa-solid fa-check text-xs" aria-hidden="true"></i> }{{ player.name }}
            </button>
          }
        </div>
      }
    }
    @if (error()) {
      <p [class]="ui.error" role="alert">{{ error() }}</p>
    }
  `,
})
export class ResultEditorComponent {
  private readonly plays = inject(PlaysService);
  readonly play = input.required<Play>();
  protected readonly ui = ui;
  protected readonly error = signal('');
  protected readonly coopOptions: { value: CoopResult; label: string }[] = [
    { value: 'won', label: 'We won' },
    { value: 'lost', label: 'We lost' },
  ];

  protected readonly teams = computed(() => teamTotals(this.play().players).map(t => t.team));
  private readonly winners = computed(() => new Set(this.play().players.filter(p => p.won).map(p => p.id)));
  /** The winners shown are the ones the scores point to. */
  protected readonly suggested = computed(() => {
    const suggestion = suggestWinners(this.play().players, this.play().scoring, this.play().sheet);
    const winners = this.winners();
    return suggestion.size > 0 && suggestion.size === winners.size && [...suggestion].every(id => winners.has(id));
  });

  protected teamWon(team: string): boolean {
    const members = this.play().players.filter(p => p.team === team);
    return members.length > 0 && members.every(p => p.won);
  }

  protected toggle(playerId: string): Promise<void> {
    const winners = new Set(this.winners());
    if (winners.has(playerId)) winners.delete(playerId);
    else winners.add(playerId);
    return this.change(play => applyResult(play, winners, null));
  }

  protected toggleTeam(team: string): Promise<void> {
    const on = !this.teamWon(team);
    const winners = new Set(this.winners());
    for (const p of this.play().players) if (p.team === team) on ? winners.add(p.id) : winners.delete(p.id);
    return this.change(play => applyResult(play, winners, null));
  }

  protected setCoop(result: CoopResult): Promise<void> {
    return this.change(play => applyResult(play, new Set(), result));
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
