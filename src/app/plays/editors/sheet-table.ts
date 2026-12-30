import { Component, ElementRef, afterRenderEffect, computed, inject, input, output, untracked } from '@angular/core';

import { PlayPlayer, PlaySheet, SheetRow, SheetValue } from '../play.types';
import { isMet, isOn, needText, pointsAt, roundTotal, valueAt } from '../scoresheet';
import { ui } from '../ui';
import { ScoreInputComponent } from './score-input';

type Line =
  | { key: string; kind: 'heading'; label: string; round?: number }
  | { key: string; kind: 'row'; label: string; row: SheetRow; round: number; name: string }
  | { key: string; kind: 'subtotal'; label: string; round: number };

export type SheetEntry = { playerId: string; row: SheetRow; round: number; value: SheetValue };

/** A filled-in scoresheet: players as columns, rows as rows, totals always in view at the bottom. */
@Component({
  selector: 'app-sheet-table',
  imports: [ScoreInputComponent],
  host: { class: 'block' },
  template: `
    <div class="overflow-auto" [class]="ui.card + ' ' + (short() ? 'max-h-[56dvh]' : 'max-h-[70dvh]')" tabindex="0" role="region" aria-label="Scoresheet">
      <table class="min-w-full border-separate border-spacing-0 text-sm">
        <thead>
          <tr>
            <th scope="col" class="sticky top-0 left-0 z-20 w-[100px] min-w-[100px] text-left" [class]="cell"><span class="sr-only">Row</span></th>
            @for (player of players(); track player.id) {
              <th scope="col" class="sticky top-0 z-10 w-20 min-w-20 max-w-28 text-right font-semibold" [class]="cell">
                <span class="line-clamp-2 wrap-anywhere">{{ player.name }}</span>
              </th>
            }
          </tr>
        </thead>
        <tbody>
          @for (line of lines(); track line.key) {
            <tr [attr.data-line]="line.key">
              @switch (line.kind) {
                @case ('heading') {
                  <th scope="colgroup" [attr.colspan]="players().length + 1" class="text-left text-[13px] font-semibold" [class]="cell + ' ' + ui.muted">
                    <span class="sticky left-2">{{ line.label }}</span>
                  </th>
                }
                @case ('row') {
                  <th scope="row" class="sticky left-0 z-10 text-left font-normal wrap-anywhere" [class]="cell">
                    {{ line.label }}
                    @if (line.row.kind === 'tiebreak') { <span class="block text-xs" [class]="ui.muted">tie-breaker</span> }
                  </th>
                  @for (player of players(); track player.id) {
                    @let value = valueAt(sheet(), player.id, line.row.id, line.round);
                    @let points = pointsAt(sheet(), player.id, line.row, line.round);
                    @let missing = value !== null && !isMet(sheet(), player.id, line.row, line.round);
                    <td class="text-right align-top tabular-nums" [class]="cell">
                      @if (!editable()) {
                        @if (line.row.kind === 'choice' || line.row.kind === 'count' || missing) {
                          {{ points ?? '–' }}
                          @if (value !== null) { <span class="block text-xs wrap-anywhere" [class]="ui.muted">{{ shown(line.row, value) }}</span> }
                        } @else { {{ value ?? '–' }} }
                      } @else if (line.row.kind === 'choice') {
                        <select [class]="ui.input" class="w-full px-1 text-right" [attr.aria-label]="line.name + ', ' + player.name"
                          (change)="choose(player.id, line.row, line.round, $event)">
                          <option value="" [selected]="value === null">—</option>
                          @for (option of line.row.options; track option.id) {
                            <option [value]="option.id" [selected]="option.id === value">{{ option.label }} · {{ option.points }}</option>
                          }
                        </select>
                      } @else {
                        <app-score-input [compact]="true" [whole]="line.row.kind === 'count'" [value]="number(value)" [label]="line.name + ', ' + player.name"
                          (entered)="enter(player.id, line.row, line.round, $event)"
                          (refused)="refused.emit(line.row.kind === 'count' ? 'Type how many as a whole number.' : 'Scores are numbers with at most two decimals.')"
                          (keydown.enter)="next($event)" />
                        @if ((line.row.kind === 'count' || missing) && points !== null) {
                          <span class="block pt-0.5 text-xs" [class]="ui.muted">{{ points }} pts</span>
                        }
                      }
                      @if (missing) { <span class="block text-xs wrap-anywhere" [class]="ui.muted">Only if {{ needText(line.row, sheet().rows) }}</span> }
                    </td>
                  }
                }
                @case ('subtotal') {
                  <th scope="row" class="sticky left-0 z-10 text-left text-[13px] font-semibold" [class]="cell">{{ line.label }}</th>
                  @for (player of players(); track player.id) {
                    <td class="text-right font-semibold tabular-nums" [class]="cell">{{ roundTotal(sheet(), player.id, line.round) ?? '–' }}</td>
                  }
                }
              }
            </tr>
          }
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" class="sticky bottom-0 left-0 z-20 text-left font-bold" [class]="cell">Total</th>
            @for (player of players(); track player.id) {
              <td class="sticky bottom-0 z-10 text-right text-base font-bold tabular-nums" [class]="cell"
                [class.text-amber-600]="ranks().get(player.id) === 1" [class.dark:text-amber-400]="ranks().get(player.id) === 1">
                {{ player.score ?? '–' }}
              </td>
            }
          </tr>
        </tfoot>
      </table>
    </div>
  `,
})
export class SheetTableComponent {
  readonly players = input.required<PlayPlayer[]>();
  readonly sheet = input.required<PlaySheet>();
  readonly editable = input(false);
  /** Player ID to rank, to mark who is ahead. */
  readonly ranks = input<ReadonlyMap<string, number>>(new Map());
  /** Leaves room on the screen for buttons below it. */
  readonly short = input(false);
  /** The round to scroll to, from 1. */
  readonly round = input<number | null>(null);
  readonly entered = output<SheetEntry>();
  /** What was wrong with what was typed. */
  readonly refused = output<string>();
  protected readonly ui = ui;
  protected readonly cell = 'border-b border-gray-200 bg-white px-1.5 py-1.5 dark:border-gray-700 dark:bg-gray-800';
  protected readonly valueAt = valueAt;
  protected readonly pointsAt = pointsAt;
  protected readonly isMet = isMet;
  protected readonly needText = needText;
  protected readonly roundTotal = roundTotal;

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  /** Where each round starts. Worked out apart from the values, so typing one doesn't scroll. */
  private readonly roundLine = computed(() => {
    const [sheet, round] = [this.sheet(), this.round()];
    const repeated = sheet.rows.filter(r => r.perRound && isOn(sheet, r));
    if (round === null || round > sheet.rounds || repeated.length === 0) return null;
    return repeated.length === 1 ? `${repeated[0].id}:${round - 1}` : `h${round - 1}`;
  });

  constructor() {
    afterRenderEffect(() => {
      const key = this.roundLine();
      if (key !== null) untracked(() => this.showLine(key));
    });
  }

  /** Scrolls the table, not the page, to put a line under the player names. */
  private showLine(key: string): void {
    const line = [...this.host.querySelectorAll<HTMLElement>('tr')].find(tr => tr.dataset['line'] === key);
    const frame = this.host.querySelector<HTMLElement>('[role="region"]')!;
    if (line) frame.scrollTop += line.getBoundingClientRect().top - frame.getBoundingClientRect().top - frame.querySelector('thead')!.offsetHeight;
  }

  /** Rounds first: one line each when a single row repeats, else a block each. Then the rows filled in once. */
  protected readonly lines = computed<Line[]>(() => {
    const sheet = this.sheet();
    const rows = sheet.rows.filter(r => isOn(sheet, r));
    const repeated = rows.filter(r => r.perRound);
    const once = [...rows.filter(r => !r.perRound && r.kind !== 'tiebreak'), ...rows.filter(r => r.kind === 'tiebreak')];
    const rounds = [...Array(repeated.length ? sheet.rounds : 0).keys()];
    const lines: Line[] = [];
    const line = (row: SheetRow, round: number, label = row.name): Line => ({
      key: `${row.id}:${round}`, kind: 'row', label, row, round, name: row.perRound ? `${row.name}, round ${round + 1}` : row.name,
    });
    if (repeated.length === 1) {
      lines.push({ key: 'rounds', kind: 'heading', label: repeated[0].name });
      lines.push(...rounds.map(round => line(repeated[0], round, `Round ${round + 1}`)));
    } else {
      for (const round of rounds) {
        lines.push({ key: `h${round}`, kind: 'heading', label: `Round ${round + 1}` });
        lines.push(...repeated.map(row => line(row, round)));
        lines.push({ key: `s${round}`, kind: 'subtotal', label: `Round ${round + 1} total`, round });
      }
    }
    if (repeated.length && once.length) lines.push({ key: 'once', kind: 'heading', label: 'Whole game' });
    return [...lines, ...once.map(row => line(row, 0))];
  });

  protected number(value: SheetValue): number | null {
    return typeof value === 'number' ? value : null;
  }

  /** What was entered, where the cell shows its points. */
  protected shown(row: SheetRow, value: SheetValue): string {
    return row.kind === 'choice' ? (row.options.find(o => o.id === value)?.label ?? '') : row.kind === 'count' ? `× ${value}` : `${value}`;
  }

  protected enter(playerId: string, row: SheetRow, round: number, value: SheetValue): void {
    this.entered.emit({ playerId, row, round, value });
  }

  protected choose(playerId: string, row: SheetRow, round: number, event: Event): void {
    this.enter(playerId, row, round, (event.target as HTMLSelectElement).value || null);
  }

  /** To the next player in the row, then to the next row. */
  protected next(event: Event): void {
    event.preventDefault();
    const field = event.target as HTMLElement;
    const fields = [...field.closest('table')!.querySelectorAll<HTMLElement>('tbody input, tbody select')];
    const following = fields[fields.indexOf(field) + 1];
    if (following) following.focus();
    else field.blur();
  }
}
