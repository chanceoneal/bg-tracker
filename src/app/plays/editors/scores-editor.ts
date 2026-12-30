import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { RouterLink } from '@angular/router';

import { CoopResult, Play, PlayPlayer, PlaySheet, SCORINGS, Scoring } from '../play.types';
import { ranks, teamTotals, withScoring } from '../play-result';
import { PlaysService } from '../plays.service';
import { SheetContent, addRound, copyForPlay, withRounds, hasRounds, hasValues, isOn, lastRoundHasValues, removeLastRound, setValue, toggleRow, MAX_ROUNDS } from '../scoresheet';
import { ScoresheetsService } from '../scoresheets.service';
import { SheetOffersComponent } from '../sheet-offers';
import { liveSignal } from '../../sync/live-signal';
import { ui } from '../ui';
import { ScoreInputComponent } from './score-input';
import { SheetEntry, SheetTableComponent } from './sheet-table';

/**
 * How the game is won, and the scores: on the game's scoresheet when it has one, else one per
 * player, ranked as they are typed. What is put inside it shows right below the scores.
 */
@Component({
  selector: 'app-scores-editor',
  imports: [NgTemplateOutlet, RouterLink, ScoreInputComponent, SheetTableComponent, SheetOffersComponent],
  template: `
    @if (!scoresFirst()) {
      <ng-container [ngTemplateOutlet]="howWon" />
    }

    @if (play().scoring === 'coop') {
      <div class="mt-4 grid grid-cols-2 gap-2" role="group" aria-label="Result">
        <button type="button" [class]="ui.chip + ' justify-center ' + (play().coopResult === 'won' ? ui.chipOn : ui.chipOff)"
          [attr.aria-pressed]="play().coopResult === 'won'" (click)="setCoop('won')">We won</button>
        <button type="button" [class]="ui.chip + ' justify-center ' + (play().coopResult === 'lost' ? ui.chipOn : ui.chipOff)"
          [attr.aria-pressed]="play().coopResult === 'lost'" (click)="setCoop('lost')">We lost</button>
      </div>
      <label class="mt-3 flex min-h-11 items-center gap-2 text-[13px]">
        <input type="checkbox" class="size-5" [checked]="keepsScore()" (change)="coopScores.set(!keepsScore())" />
        This game keeps a score
      </label>
    }

    @if (showScores()) {
      @if (sheet(); as sheet) {
        @if (!scoresFirst()) {
          <ng-container [ngTemplateOutlet]="optional" />
        }
        <app-sheet-table class="mt-4" [short]="scoresFirst()" [round]="round()" [players]="play().players" [sheet]="sheet" [ranks]="ranked()" [editable]="true"
          (entered)="enter($event)" (refused)="error.set($event)" />
        @if (rounds()) {
          <div class="mt-2 flex gap-2">
            <button type="button" [class]="ui.secondary" class="flex-1" [disabled]="sheet.rounds >= maxRounds" (click)="addRound()">
              <i class="fa-solid fa-plus" aria-hidden="true"></i>Add round
            </button>
            @if (sheet.rounds > 1) {
              <button type="button" [class]="ui.danger" class="flex-1" (click)="removeRound()">Remove round {{ sheet.rounds }}</button>
            }
          </div>
        }
      }
      @if (!sheet() || play().scoring === 'teams') {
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
              @if (sheet()) {
                <span class="w-16 flex-none text-right font-semibold tabular-nums">{{ player.score ?? '–' }}</span>
              } @else {
                <app-score-input class="w-20 flex-none" [label]="player.name + '’s score'" [value]="player.score"
                  (entered)="setScore(player, $event)" (refused)="error.set('Scores are numbers with at most two decimals.')" />
              }
            </li>
          }
        </ul>
      }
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
      @if (!scoresFirst()) {
        <ng-container [ngTemplateOutlet]="sheetLinks" />
      }
    }
    <ng-content />
    @if (scoresFirst()) {
      <button type="button" [class]="ui.quiet" class="mt-1" [attr.aria-expanded]="optionsOpen()" (click)="options.set(!optionsOpen())">
        {{ optionalRows().length > 0 && showScores() ? 'How is it won, and optional rows' : 'How is it won?' }}<span class="ml-1.5 font-normal" [class]="ui.muted">{{ scoringLabel() }}</span>
        <i class="fa-solid ml-2 text-xs" [class]="optionsOpen() ? 'fa-chevron-up' : 'fa-chevron-down'" aria-hidden="true"></i>
      </button>
      @if (optionsOpen()) {
        <ng-container [ngTemplateOutlet]="howWon" />
        <ng-container [ngTemplateOutlet]="optional" />
      }
      @if (showScores()) {
        <ng-container [ngTemplateOutlet]="sheetLinks" />
      }
    }

    <ng-template #howWon>
      <fieldset>
        <legend class="mb-2 text-[13px] font-semibold" [class]="ui.muted">How is it won?</legend>
        <div class="flex flex-wrap gap-2">
          @for (option of scorings; track option.value) {
            <button type="button" [class]="ui.chip + ' ' + (play().scoring === option.value ? ui.chipOn : ui.chipOff)"
              [attr.aria-pressed]="play().scoring === option.value" (click)="setScoring(option.value)">{{ option.label }}</button>
          }
        </div>
      </fieldset>
    </ng-template>
    <ng-template #optional>
      @if (showScores() && optionalRows().length > 0) {
        <div class="mt-4 flex flex-wrap gap-2" role="group" aria-label="Optional rows">
          @for (row of optionalRows(); track row.id) {
            <button type="button" [class]="ui.chip + ' ' + (isOn(sheet()!, row) ? ui.chipOn : ui.chipOff)"
              [attr.aria-pressed]="isOn(sheet()!, row)" (click)="toggle(row.id)">{{ row.name }}</button>
          }
        </div>
      }
    </ng-template>
    <ng-template #sheetLinks>
      @if (sheet()) {
        <div class="mt-1 flex flex-wrap">
          <button type="button" [class]="ui.quiet" class="flex-1" (click)="justTotals()">Just totals</button>
          <a [routerLink]="sheetLink()" [queryParams]="{ play: play().id }" [class]="ui.quiet" class="flex-1">Change scoresheet</a>
        </div>
      } @else if (gameSheet()) {
        <button type="button" [class]="ui.quiet" class="mt-1" (click)="mode.set('sheet')">Use the scoresheet</button>
      } @else if (canMake()) {
        <a [routerLink]="sheetLink()" [queryParams]="{ play: play().id }" [class]="ui.quiet" class="mt-1">Make a scoresheet</a>
        @if (play().bggId; as bggId) {
          <app-sheet-offers [bggId]="bggId" (use)="copy($event)" />
        }
      }
    </ng-template>
    @if (error()) {
      <p [class]="ui.error" role="alert">{{ error() }}</p>
    }
  `,
})
export class ScoresEditorComponent {
  private readonly plays = inject(PlaysService);
  readonly play = input.required<Play>();
  /** For the table: the scores come first, and how the game is won is folded away below them. */
  readonly scoresFirst = input(false);
  /** The round being scored, to scroll to. */
  readonly round = input<number | null>(null);
  protected readonly ui = ui;
  protected readonly scorings = SCORINGS;
  protected readonly error = signal('');
  private readonly sheets = inject(ScoresheetsService);
  protected readonly isOn = isOn;
  protected readonly maxRounds = MAX_ROUNDS;
  private readonly playId = computed(() => this.play().id);
  /** Whether a co-op game shows scores; undefined until the user says. */
  protected readonly coopScores = linkedSignal<string, boolean | undefined>({ source: this.playId, computation: () => undefined });
  /** Scoresheet or just totals; null until the user chooses. */
  protected readonly mode = linkedSignal<string, 'sheet' | 'totals' | null>({ source: this.playId, computation: () => null });

  protected readonly gameSheet = computed(() => this.sheets.find(this.play()));
  /**
   * The sheet on screen: the play's own copy, or before anything is entered the game's. Scores typed
   * without a sheet stay plain totals until the user asks for it.
   */
  protected readonly sheet = computed(() => {
    const { sheet, players } = this.play();
    if (sheet) return sheet;
    const mode = this.mode();
    const [game, plays] = [this.gameSheet(), this.plays.plays()];
    if (!game || plays === undefined || mode === 'totals' || (mode === null && players.some(p => p.score !== null))) return null;
    return withRounds(copyForPlay(game, this.lastOff()), this.play().round?.number ?? 1);
  });
  /** The optional rows left out the last time this game was played with a sheet. */
  private readonly lastOff = computed(() => {
    const { id, bggId, placeholderId } = this.play();
    const last = this.plays.finished().find(p => p.id !== id && p.sheet && p.bggId === bggId && p.placeholderId === placeholderId);
    return last?.sheet?.off ?? [];
  });
  /** Whether the settings below the scores show; null until the user says. Without scores they are all there is. */
  protected readonly options = linkedSignal<string, boolean | null>({ source: this.playId, computation: () => null });
  protected readonly optionsOpen = computed(() => this.options() ?? this.play().scoring === 'none');
  protected readonly scoringLabel = computed(() => SCORINGS.find(s => s.value === this.play().scoring)!.label);
  protected readonly optionalRows = computed(() => this.sheet()?.rows.filter(r => r.optional) ?? []);
  protected readonly rounds = computed(() => !!this.sheet() && hasRounds(this.sheet()!));
  protected readonly sheetLink = computed(() => {
    const { bggId, placeholderId } = this.play();
    return bggId !== null ? ['/games', bggId, 'scoresheet'] : ['/games/p', placeholderId, 'scoresheet'];
  });
  /** An expansion's rows go on its base game's sheet. */
  private readonly expansions = liveSignal<Set<number>>(
    async db => new Set((await db.games.filter(g => g.kind === 'expansion').primaryKeys()) as number[]),
    new Set(),
  );
  protected readonly canMake = computed(() => this.sheets.loaded() && !this.expansions().has(this.play().bggId ?? 0));
  protected readonly keepsScore = computed(
    () => this.coopScores() ?? (this.gameSheet()?.scoring === 'coop' || !!this.play().sheet || this.play().players.some(p => p.score !== null)),
  );

  protected readonly showScores = computed(() => {
    const scoring = this.play().scoring;
    if (scoring === 'none') return false;
    return scoring !== 'coop' || this.keepsScore();
  });
  protected readonly ranked = computed(() => ranks(this.play().players, this.play().scoring, this.play().sheet));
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
    return this.change(play => withScoring(play, scoring));
  }

  protected setCoop(result: CoopResult): Promise<void> {
    return this.change(play => ({ ...play, coopResult: result, players: play.players.map(p => ({ ...p, won: result === 'won' })) }));
  }

  protected enter({ playerId, row, round, value }: SheetEntry): Promise<void> {
    return this.changeSheet((play, sheet) => setValue(play, sheet, playerId, row, round, value));
  }

  protected toggle(rowId: string): Promise<void> {
    return this.changeSheet((play, sheet) => toggleRow(play, sheet, rowId));
  }

  protected addRound(): Promise<void> {
    return this.changeSheet(addRound);
  }

  protected async removeRound(): Promise<void> {
    const sheet = this.sheet()!;
    if (lastRoundHasValues(sheet) && !confirm(`Remove round ${sheet.rounds} and its scores?`)) return;
    await this.changeSheet(removeLastRound);
  }

  /** Back to one score per player. The totals stay. */
  protected async justTotals(): Promise<void> {
    const sheet = this.play().sheet;
    if (sheet && hasValues(sheet) && !confirm('Keep only the totals? What was entered on the scoresheet will be gone.')) return;
    this.mode.set('totals');
    if (sheet) await this.change(play => ({ ...play, sheet: null }));
  }

  /** Makes a friend's sheet the user's own for this game. */
  protected async copy(content: SheetContent): Promise<void> {
    this.error.set('');
    const { id, bggId, placeholderId } = this.play();
    try {
      await this.sheets.save({ bggId, placeholderId }, content, id);
      this.mode.set('sheet');
    } catch {
      this.error.set('The scoresheet couldn’t be saved. Try again.');
    }
  }

  /** The first change gives the play its own copy of the sheet on screen. */
  private changeSheet(fn: (play: Play, sheet: PlaySheet) => Play): Promise<void> {
    const shown = this.sheet();
    if (!shown) return Promise.resolve();
    return this.change(play => fn(play, play.sheet ?? shown));
  }

  protected setScore(player: PlayPlayer, score: number | null): Promise<void> {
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
