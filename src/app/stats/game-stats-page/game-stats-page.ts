import { Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';

import { PlayListComponent } from '../../plays/play-list';
import { shortDate } from '../../plays/play-summary';
import { playedOnFor } from '../../plays/play-times';
import { ui } from '../../plays/ui';
import { PageTitle } from '../../shell/page-title';
import { FilterBarComponent } from '../filter-bar';
import { injectFilters } from '../filter-state';
import { PAGE, filterPlays, gameKey } from '../filters';
import { ScoreChartComponent } from '../score-chart';
import { best, scoresOf, summarize, withMe } from '../stats';
import { coopTile, number, rateTile, timeTile } from '../stats-text';
import { StatsService } from '../stats.service';
import { TilesComponent } from '../tiles';

const WON_BY: Record<string, string> = { highest: 'highest score wins', lowest: 'lowest score wins', teams: 'teams', coop: 'co-op' };

/** `/stats/games/:bggId` and `/stats/games/p/:id`: one game's figures, scores and plays. */
@Component({
  selector: 'app-game-stats-page',
  imports: [RouterLink, FilterBarComponent, TilesComponent, ScoreChartComponent, PlayListComponent],
  template: `
    <div class="nav:max-w-[1000px]">
      @if (name(); as name) {
        <a [routerLink]="gamePage()" class="mb-2 inline-flex min-h-11 items-center gap-2 font-semibold text-blue-600 dark:text-blue-400">
          <i class="fa-solid fa-dice" aria-hidden="true"></i><span class="wrap-anywhere">{{ name }}</span>
        </a>
      }
      <app-filter-bar kind="game" [filters]="filters()" (changed)="state.set($event)" (cleared)="state.clear()" />
      @if (stats.loaded()) {
        @if (plays().length === 0) {
          <p class="mt-4 rounded-[14px] border border-dashed border-gray-300 px-4 py-6 text-center text-[13px] dark:border-gray-700" [class]="ui.muted">
            {{ name() ? 'None of your plays match.' : 'You haven’t played this game yet.' }}
          </p>
        } @else {
          <app-tiles class="mt-4 block" [tiles]="tiles()" />
          @if (scores(); as scores) {
            <h2 [class]="ui.heading">Scores</h2>
            <div [class]="ui.card" class="overflow-x-auto">
            <table class="w-full border-separate border-spacing-0 text-right tabular-nums">
              <thead>
                <tr class="text-[13px]" [class]="ui.muted">
                  <td></td>
                  @for (column of columns(); track column) { <th scope="col" class="px-2 nav:px-3 py-2 font-semibold">{{ column }}</th> }
                </tr>
              </thead>
              <tbody>
                @for (row of scoreRows(); track row.who) {
                  <tr>
                    <th scope="row" class="border-t border-gray-200 px-2 nav:px-3 py-2.5 text-left font-semibold dark:border-gray-700">{{ row.who }}</th>
                    @for (value of row.values; track $index) {
                      <td class="border-t border-gray-200 px-2 nav:px-3 py-2.5 dark:border-gray-700">{{ value }}</td>
                    }
                  </tr>
                }
              </tbody>
            </table>
            </div>
            @if (scores.otherWay > 0) {
              <p class="mt-2 text-[13px]" [class]="ui.muted">{{ leftOut() }}</p>
            }
            @if (scores.mine.length > 1) {
              <h2 [class]="ui.heading">Your scores over time</h2>
              <app-score-chart [scores]="scores" />
            }
          }
          <h2 [class]="ui.heading">Plays</h2>
          <app-play-list [plays]="shown()" />
          @if (plays().length > shown().length) {
            <button type="button" [class]="ui.quiet" (click)="more()">Show more</button>
          }
        }
      }
    </div>
  `,
})
export class GameStatsPageComponent {
  protected readonly stats = inject(StatsService);
  protected readonly state = injectFilters();
  protected readonly ui = ui;
  private readonly params = toSignal(
    inject(ActivatedRoute).paramMap.pipe(map(params => ({ bggId: params.get('bggId'), id: params.get('id') }))),
    { requireSync: true },
  );
  private readonly key = computed(() => (this.params().bggId !== null ? `g${this.params().bggId}` : `p${this.params().id}`));
  protected readonly gamePage = computed(() => (this.params().bggId !== null ? ['/games', this.params().bggId] : ['/games/p', this.params().id]));
  /** The page is one game's, so a game in the address doesn't count. */
  protected readonly filters = computed(() => ({ ...this.state.filters(), game: null }));

  private readonly all = computed(() => withMe(this.stats.counted()).filter(p => gameKey(p) === this.key()));
  protected readonly name = computed(() => this.all().at(0)?.gameName ?? null);
  protected readonly plays = computed(() => filterPlays(this.all(), this.filters(), this.stats.people(), playedOnFor(new Date())));
  protected readonly shown = computed(() => this.plays().slice(0, this.filters().show));

  protected readonly tiles = computed(() => {
    const summary = summarize(this.plays());
    return [
      { label: 'Plays', value: String(summary.plays), note: `Last on ${shortDate(this.plays()[0].playedOn)}` },
      ...(summary.wins.of > 0 || summary.coop.of === 0 ? [rateTile(summary.wins)] : []),
      ...(summary.coop.of > 0 ? [coopTile(summary.coop)] : []),
      timeTile(summary, true),
    ];
  });
  protected readonly scores = computed(() => scoresOf(this.plays()));
  protected readonly columns = computed(() => ['Average', 'Highest', 'Lowest', ...(this.scores()?.scoring === 'coop' ? [] : ['Best'])]);
  protected readonly scoreRows = computed(() => {
    const scores = this.scores();
    if (!scores) return [];
    return [{ who: 'You', line: scores.me }, { who: 'Everyone', line: scores.everyone }].flatMap(({ who, line }) => {
      if (!line) return [];
      const top = best(line, scores.scoring);
      return [{ who, values: [line.average, line.highest, line.lowest, ...(top === null ? [] : [top])].map(number) }];
    });
  });
  protected readonly leftOut = computed(() => {
    const { otherWay, scoring } = this.scores()!;
    return `Only plays scored like the latest one (${WON_BY[scoring]}). ${otherWay} scored another way ${otherWay === 1 ? 'is' : 'are'} left out.`;
  });

  constructor() {
    inject(PageTitle).follow(computed(() => (this.name() ? `${this.name()} stats` : null)));
  }

  protected more(): void {
    this.state.set({ show: this.filters().show + PAGE });
  }
}
