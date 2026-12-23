import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';

import { gameKey } from './filters';
import { summarize, withMe } from './stats';
import { countOf } from './stats-text';
import { StatsService } from './stats.service';

/** A game page's way to its stats: "Played 6 times · won 4 of 6". Nothing before the first play. */
@Component({
  selector: 'app-game-record',
  imports: [RouterLink],
  template: `
    @if (text(); as text) {
      <a [routerLink]="link()" class="mt-2 inline-flex min-h-11 items-center gap-2 font-semibold text-blue-600 dark:text-blue-400">
        <i class="fa-solid fa-chart-simple" aria-hidden="true"></i>{{ text }}
      </a>
    }
  `,
})
export class GameRecordComponent {
  private readonly stats = inject(StatsService);
  readonly game = input.required<{ bggId: number | null; placeholderId: string | null }>();
  protected readonly link = computed(() => {
    const { bggId, placeholderId } = this.game();
    return bggId !== null ? ['/stats/games', bggId] : ['/stats/games/p', placeholderId];
  });
  protected readonly text = computed(() => {
    const { bggId, placeholderId } = this.game();
    const key = bggId !== null ? `g${bggId}` : `p${placeholderId}`;
    const { plays, wins, coop } = summarize(withMe(this.stats.counted()).filter(p => gameKey(p) === key));
    if (plays === 0) return null;
    return [
      `Played ${countOf(plays, 'time')}`,
      ...(wins.of > 0 ? [`won ${wins.won} of ${wins.of}`] : []),
      ...(coop.of > 0 ? [`won ${coop.won} of ${coop.of} together`] : []),
    ].join(' · ');
  });
}
