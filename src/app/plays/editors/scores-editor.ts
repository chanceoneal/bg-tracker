import { Component, computed, inject, input, signal } from '@angular/core';

import { CoopResult, Play, PlayPlayer, SCORINGS, Scoring } from '../play.types';
import { ranks, teamTotals } from '../play-result';
import { PlaysService } from '../plays.service';
import { ui } from '../ui';

/** A score as typed: empty is null, otherwise a number with at most two decimals. */
export function parseScore(text: string): number | null | 'invalid' {
  const clean = text.trim().replace(',', '.');
  if (clean === '') return null;
  if (!/^-?\d+(\.\d{1,2})?$/.test(clean)) return 'invalid';
  return Number(clean);
}

/** How the game is won, and one score per player, ranked as they are typed. */
@Component({
  selector: 'app-scores-editor',
  template: `
    <fieldset>
      <legend class="mb-2 text-[13px] font-semibold" [class]="ui.muted">How is it won?</legend>
      <div class="flex flex-wrap gap-2">
        @for (option of scorings; track option.value) {
          <button type="button" [class]="ui.chip + ' ' + (play().scoring === option.value ? ui.chipOn : ui.chipOff)"
            [attr.aria-pressed]="play().scoring === option.value" (click)="setScoring(option.value)">{{ option.label }}</button>
        }
      </div>
    </fieldset>

    @if (play().scoring === 'coop') {
      <div class="mt-4 grid grid-cols-2 gap-2" role="group" aria-label="Result">
        <button type="button" [class]="ui.chip + ' justify-center ' + (play().coopResult === 'won' ? ui.chipOn : ui.chipOff)"
          [attr.aria-pressed]="play().coopResult === 'won'" (click)="setCoop('won')">We won</button>
        <button type="button" [class]="ui.chip + ' justify-center ' + (play().coopResult === 'lost' ? ui.chipOn : ui.chipOff)"
          [attr.aria-pressed]="play().coopResult === 'lost'" (click)="setCoop('lost')">We lost</button>
      </div>
      <label class="mt-3 flex min-h-11 items-center gap-2 text-[13px]">
        <input type="checkbox" class="size-5" [checked]="coopScores()" (change)="coopScores.set(!coopScores())" />
        This game keeps a score
      </label>
    }

    @if (showScores()) {
      <ul class="mt-4" [class]="ui.card">
        @for (player of ordered(); track player.id) {
          <li [class]="ui.row">
            <span class="w-6 flex-none text-center font-bold" [class]="rankOf(player) === 1 ? 'text-amber-500' : ui.muted">
              {{ rankOf(player) ?? '–' }}
            </span>
            <span class="min-w-0 flex-1 font-semibold wrap-anywhere">{{ player.name }}</span>
            @if (play().scoring === 'teams') {
              <select [class]="ui.input" class="w-28 flex-none text-sm" [attr.aria-label]="player.name + '’s team'"
                [value]="player.team ?? ''" (change)="setTeam(player, $event)">
                @for (team of teamNames(); track team) {
                  <option [value]="team" [selected]="team === player.team">{{ team }}</option>
                }
                <option value="__new">New team</option>
              </select>
            }
            <input type="text" inputmode="decimal" autocomplete="off" placeholder="—" [class]="ui.input"
              class="w-20 flex-none text-right" [attr.aria-label]="player.name + '’s score'"
              [value]="player.score ?? ''" (change)="setScore(player, $event)" />
          </li>
        }
      </ul>
      @if (play().scoring === 'teams' && totals().length > 0) {
        <ul class="mt-2 flex flex-col gap-2" aria-label="Team totals">
          @for (total of totals(); track total.team) {
            <li class="flex items-center gap-2">
              <input [class]="ui.input" class="min-w-0 flex-1" maxlength="30" [value]="total.team"
                [attr.aria-label]="'Rename ' + total.team" (change)="renameTeam(total.team, $event)" />
              <span class="w-20 text-right font-bold">{{ total.total ?? '—' }}</span>
            </li>
          }
        </ul>
      }
      @if (unscored().length > 0 && unscored().length < play().players.length) {
        <p class="mt-2 text-[13px]" [class]="ui.muted">{{ unscoredText() }}</p>
      }
    }
    @if (error()) {
      <p [class]="ui.error" role="alert">{{ error() }}</p>
    }
  `,
})
export class ScoresEditorComponent {
  private readonly plays = inject(PlaysService);
  readonly play = input.required<Play>();
  protected readonly ui = ui;
  protected readonly scorings = SCORINGS;
  protected readonly error = signal('');
  protected readonly coopScores = signal(false);

  protected readonly showScores = computed(() => {
    const scoring = this.play().scoring;
    if (scoring === 'none') return false;
    return scoring !== 'coop' || this.coopScores() || this.play().players.some(p => p.score !== null);
  });
  private readonly ranked = computed(() => ranks(this.play().players, this.play().scoring));
  /** Ranked players first, by rank; the rest in the order they were added. */
  protected readonly ordered = computed(() => {
    const r = this.ranked();
    return [...this.play().players].sort((a, b) => (r.get(a.id) ?? Infinity) - (r.get(b.id) ?? Infinity));
  });
  protected readonly totals = computed(() => teamTotals(this.play().players));
  protected readonly teamNames = computed(() => {
    const names = [...new Set(this.play().players.flatMap(p => (p.team ? [p.team] : [])))];
    return names.length > 0 ? names : ['Team 1'];
  });
  protected readonly unscored = computed(() => this.play().players.filter(p => p.score === null));
  protected readonly unscoredText = computed(() => {
    const names = this.unscored().map(p => p.name);
    const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
    return `${list}${names.length === 1 ? '’s score is' : '’s scores are'} still empty.`;
  });

  protected rankOf(player: PlayPlayer): number | undefined {
    return this.ranked().get(player.id);
  }

  protected setScoring(scoring: Scoring): Promise<void> {
    return this.change(play => {
      if (play.scoring === scoring) return play;
      const players = play.players.map((p, i) => ({
        ...p,
        won: false,
        team: scoring === 'teams' ? (p.team ?? `Team ${(i % 2) + 1}`) : null,
      }));
      return { ...play, scoring, coopResult: null, players };
    });
  }

  protected setCoop(result: CoopResult): Promise<void> {
    return this.change(play => ({ ...play, coopResult: result, players: play.players.map(p => ({ ...p, won: result === 'won' })) }));
  }

  protected setScore(player: PlayPlayer, event: Event): Promise<void> {
    const field = event.target as HTMLInputElement;
    const score = parseScore(field.value);
    if (score === 'invalid') {
      this.error.set('Scores are numbers with at most two decimals.');
      field.value = player.score === null ? '' : String(player.score);
      return Promise.resolve();
    }
    return this.change(play => ({ ...play, players: play.players.map(p => (p.id === player.id ? { ...p, score } : p)) }));
  }

  protected setTeam(player: PlayPlayer, event: Event): Promise<void> {
    const select = event.target as HTMLSelectElement;
    const names = this.teamNames();
    let team = select.value;
    if (team === '__new') {
      let n = names.length + 1;
      while (names.includes(`Team ${n}`)) n++;
      team = `Team ${n}`;
    }
    return this.change(play => ({ ...play, players: play.players.map(p => (p.id === player.id ? { ...p, team } : p)) }));
  }

  protected renameTeam(from: string, event: Event): Promise<void> {
    const field = event.target as HTMLInputElement;
    const to = field.value.trim();
    if (!to || this.teamNames().includes(to)) {
      field.value = from;
      return Promise.resolve();
    }
    return this.change(play => ({ ...play, players: play.players.map(p => (p.team === from ? { ...p, team: to } : p)) }));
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
