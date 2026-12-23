import { Component, computed, input, signal } from '@angular/core';

import { SheetTableComponent } from './editors/sheet-table';
import { HistoryPlay } from './play.types';
import { ranks } from './play-result';
import { resultText } from './play-summary';
import { formatMinutes, gameSeconds, setupSeconds } from './play-times';
import { ui } from './ui';

/** A finished play, read-only: result, players with their scores, times, and the scoresheet on request. */
@Component({
  selector: 'app-play-details',
  imports: [SheetTableComponent],
  template: `
    <div [class]="ui.card">
      @if (result(); as text) {
        <p [class]="ui.row" class="font-semibold"><i class="fa-solid fa-trophy text-amber-500" aria-hidden="true"></i>{{ text }}</p>
      }
      <ul>
        @for (player of play().players; track player.id) {
          <li [class]="ui.row">
            <span class="min-w-0 flex-1 wrap-anywhere" [class.font-semibold]="player.won">
              {{ player.name }}@if (player.isMe) {<span [class]="ui.muted" class="font-normal"> · you</span>}
              @if (player.team) {<span class="block text-[13px] font-normal" [class]="ui.muted">{{ player.team }}</span>}
            </span>
            <span class="flex-none tabular-nums" [class.font-semibold]="player.won">{{ player.score ?? '–' }}</span>
          </li>
        }
      </ul>
      <p class="border-t border-gray-200 px-3.5 py-2.5 text-[13px] dark:border-gray-700" [class]="ui.muted">{{ times() }}</p>
    </div>
    @if (play().sheet; as sheet) {
      <button type="button" [class]="ui.quiet" [attr.aria-expanded]="open()" (click)="open.set(!open())">
        {{ open() ? 'Hide scoresheet' : 'See scoresheet' }}
      </button>
      @if (open()) {
        <app-sheet-table [players]="play().players" [sheet]="sheet" [ranks]="ranks()" />
      }
    }
  `,
})
export class PlayDetailsComponent {
  readonly play = input.required<HistoryPlay>();
  protected readonly ui = ui;
  protected readonly open = signal(false);
  protected readonly ranks = computed(() => ranks(this.play().players, this.play().scoring, this.play().sheet));
  protected readonly result = computed(() => resultText(this.play()));
  protected readonly times = computed(() => {
    const now = new Date();
    const [setup, game] = [setupSeconds(this.play(), now), gameSeconds(this.play(), now)];
    const parts = [setup !== null && `Setup ${formatMinutes(setup)}`, game !== null && `Game ${formatMinutes(game)}`].filter(part => part);
    return parts.length > 0 ? parts.join(' · ') : 'Not timed';
  });
}
