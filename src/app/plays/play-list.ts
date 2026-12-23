import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';

import { GameThumbComponent } from './game-thumb';
import { playerNames, resultText, shortDate } from './play-summary';
import { HistoryPlay } from './play.types';
import { formatMinutes, gameSeconds } from './play-times';
import { PlaysService } from './plays.service';
import { ui } from './ui';

type Row = { play: HistoryPlay; date: string; names: string; result: string | null; time: string | null; compare: string[] | null };

/** Finished plays, newest first: a list on phones, a table from the side menu's width up. */
@Component({
  selector: 'app-play-list',
  imports: [RouterLink, GameThumbComponent],
  template: `
    <div class="nav:hidden">
      @for (group of groups(); track group.month) {
        @if (months()) {
          <h2 [class]="ui.heading">{{ group.month }}</h2>
        }
        <ul [class]="ui.card">
          @for (row of group.rows; track row.play.id) {
            <li class="border-b border-gray-200 last:border-b-0 dark:border-gray-700">
              <a [routerLink]="['/plays', row.play.id]" class="flex min-h-14 items-center gap-3 px-3.5 py-2">
                <app-game-thumb [bggId]="row.play.bggId" />
                <span class="min-w-0 flex-1">
                  <span class="block font-semibold wrap-anywhere">{{ row.play.gameName }}</span>
                  <span class="block text-[13px]" [class]="ui.muted">{{ row.date }} · {{ row.result ?? row.names }}</span>
                  @if (row.play.loggedBy) {
                    <span class="block text-[13px]" [class]="ui.muted">Logged by {{ row.play.loggedBy }}</span>
                  }
                </span>
              </a>
              @if (row.compare; as compare) {
                <a [routerLink]="compare" class="flex min-h-11 items-center px-3.5 text-[13px] text-amber-800 dark:text-amber-300">
                  Looks logged twice ·&ngsp;<b class="underline">Compare</b>
                </a>
              }
            </li>
          }
        </ul>
      }
    </div>
    <table [class]="ui.card" class="hidden w-full border-separate border-spacing-0 text-left nav:table">
      <thead>
        <tr class="text-[13px]" [class]="ui.muted">
          <th scope="col" class="px-3.5 py-2.5 font-semibold">Date</th>
          <th scope="col" class="px-3.5 py-2.5 font-semibold">Game</th>
          <th scope="col" class="px-3.5 py-2.5 font-semibold">Players</th>
          <th scope="col" class="px-3.5 py-2.5 font-semibold">Result</th>
          <th scope="col" class="px-3.5 py-2.5 text-right font-semibold">Time</th>
        </tr>
      </thead>
      @for (group of groups(); track group.month) {
        <tbody>
          @if (months()) {
            <tr>
              <th scope="rowgroup" colspan="5" class="border-t border-gray-200 bg-gray-50 px-3.5 py-2 text-[13px] font-semibold dark:border-gray-700 dark:bg-gray-900/40">
                {{ group.month }}
              </th>
            </tr>
          }
          @for (row of group.rows; track row.play.id) {
            <tr>
              <td [class]="cell" class="whitespace-nowrap">{{ row.date }}</td>
              <td [class]="cell" class="wrap-anywhere">
                <a [routerLink]="['/plays', row.play.id]" class="font-semibold text-blue-600 dark:text-blue-400">{{ row.play.gameName }}</a>
                @if (row.play.loggedBy) {
                  <span class="block text-[13px]" [class]="ui.muted">Logged by {{ row.play.loggedBy }}</span>
                }
                @if (row.compare; as compare) {
                  <a [routerLink]="compare" class="block text-[13px] text-amber-800 dark:text-amber-300">Looks logged twice · <b class="underline">Compare</b></a>
                }
              </td>
              <td [class]="cell" class="wrap-anywhere">{{ row.names }}</td>
              <td [class]="cell" class="wrap-anywhere">{{ row.result ?? '—' }}</td>
              <td [class]="cell" class="text-right whitespace-nowrap tabular-nums">{{ row.time ?? '—' }}</td>
            </tr>
          }
        </tbody>
      }
    </table>
  `,
})
export class PlayListComponent {
  private readonly service = inject(PlaysService);
  readonly plays = input.required<HistoryPlay[]>();
  /** Puts a heading above each month. */
  readonly months = input(false);
  protected readonly ui = ui;
  protected readonly cell = 'border-t border-gray-200 px-3.5 py-2.5 dark:border-gray-700';

  /** The page that settles a play logged twice, for both copies. */
  private readonly twice = computed(() => {
    const links = new Map<string, string[]>();
    for (const { mine, theirs, other } of this.service.duplicates()) {
      const first = (mine ?? other)!;
      for (const { id } of [first, theirs]) if (!links.has(id)) links.set(id, ['/plays/compare', first.id, theirs.id]);
    }
    return links;
  });

  protected readonly groups = computed(() => {
    const groups: { month: string; rows: Row[] }[] = [];
    for (const play of this.plays()) {
      const month = this.months() ? monthName(play.playedOn) : '';
      if (groups.at(-1)?.month !== month) groups.push({ month, rows: [] });
      const seconds = play.endedAt ? gameSeconds(play, new Date(play.endedAt)) : null;
      groups.at(-1)!.rows.push({
        play,
        date: shortDate(play.playedOn),
        names: playerNames(play),
        result: resultText(play),
        time: seconds ? formatMinutes(seconds) : null,
        compare: this.twice().get(play.id) ?? null,
      });
    }
    return groups;
  });
}

function monthName(playedOn: string): string {
  const [year, month] = playedOn.split('-').map(Number);
  return new Date(year, month - 1, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}
