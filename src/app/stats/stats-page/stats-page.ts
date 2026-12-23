import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';

import { FriendsService } from '../../friends/friends.service';
import { playedOnFor } from '../../plays/play-times';
import { ui } from '../../plays/ui';
import { Bar, BarListComponent } from '../bar-list';
import { FilterBarComponent } from '../filter-bar';
import { injectFilters } from '../filter-state';
import { filterPlays, forStats, toParams } from '../filters';
import { MIN_RESULTS, byGame, headToHead, overTime, percent, summarize, winRates } from '../stats';
import { coopTile, countOf, gameLink, rateTile, timeTile } from '../stats-text';
import { StatsService } from '../stats.service';
import { TilesComponent } from '../tiles';
import { TimeBarsComponent } from '../time-bars';
import { ViewSwitchComponent } from '../view-switch';

const TOP = 10;

/** `/stats`: figures and charts over the plays the user was in. */
@Component({
  selector: 'app-stats-page',
  imports: [RouterLink, ViewSwitchComponent, FilterBarComponent, TilesComponent, TimeBarsComponent, BarListComponent],
  template: `
    <div class="nav:max-w-[1000px]">
      <app-view-switch current="Stats" />
      <app-filter-bar class="mt-3 block" [filters]="state.filters()" (changed)="state.set($event)" (cleared)="state.clear()" />
      @if (stats.loaded()) {
        @if (summary().plays === 0) {
          <div class="mt-4 rounded-[14px] border border-dashed border-gray-300 px-4 py-6 text-center text-[13px] dark:border-gray-700" [class]="ui.muted">
            @if (stats.history().length === 0) {
              <p>No plays yet. Log a few and your stats build up here.</p>
            } @else {
              <p>None of your plays match.</p>
              <button type="button" [class]="ui.quiet" (click)="state.clear()">Clear filters</button>
            }
          </div>
        } @else {
          <app-tiles class="mt-4 block" [tiles]="tiles()" />
          <div class="nav:grid nav:grid-cols-2 nav:items-start nav:gap-x-6">
            <section class="nav:col-span-2">
              <h2 [class]="ui.heading">Plays per {{ yearly() ? 'year' : 'month' }}</h2>
              <app-time-bars [periods]="periods()" [filters]="state.filters()" />
            </section>
            <section>
              <h2 [class]="ui.heading">Most played</h2>
              <app-bar-list [bars]="mostPlayed()" />
              @if (games().length > mostPlayed().length) {
                <button type="button" [class]="ui.quiet" (click)="allGames.set(true)">Show all {{ games().length }}</button>
              }
            </section>
            <section>
              <h2 [class]="ui.heading">Win rate by game</h2>
              @if (rateBars().length > 0) {
                <app-bar-list [bars]="rateBars()" />
                @if (rates().games.length > rateBars().length) {
                  <button type="button" [class]="ui.quiet" (click)="allRates.set(true)">Show all {{ rates().games.length }}</button>
                }
              }
              @if (rates().tooFew > 0) {
                <p class="mt-2 text-[13px]" [class]="ui.muted">{{ tooFew() }}</p>
              } @else if (rateBars().length === 0) {
                <p class="text-[13px]" [class]="ui.muted">No results to compare yet.</p>
              }
            </section>
          </div>
          @if (rivals().length > 0) {
            <h2 [class]="ui.heading">Head-to-head</h2>
            <ul [class]="ui.card">
              @for (rival of rivals(); track rival.id) {
                <li class="border-b border-gray-200 last:border-b-0 dark:border-gray-700">
                  <a [routerLink]="['/friends', rival.id]" [queryParams]="dates()" class="flex min-h-14 items-center gap-3 px-3.5 py-2">
                    <span class="min-w-0 flex-1">
                      <span class="block font-semibold wrap-anywhere">{{ rival.name }}</span>
                      <span class="block text-[13px]" [class]="ui.muted">{{ rival.plays }}</span>
                    </span>
                    <span class="flex-none text-right text-[13px] tabular-nums">{{ rival.wins }}</span>
                    <i class="fa-solid fa-chevron-right text-xs" [class]="ui.muted" aria-hidden="true"></i>
                  </a>
                </li>
              }
            </ul>
          }
        }
      }
    </div>
  `,
})
export class StatsPageComponent {
  protected readonly stats = inject(StatsService);
  private readonly friends = inject(FriendsService);
  protected readonly state = injectFilters();
  protected readonly ui = ui;
  protected readonly allGames = signal(false);
  protected readonly allRates = signal(false);

  private readonly plays = computed(() =>
    filterPlays(this.stats.counted(), this.state.filters(), this.stats.people(), playedOnFor(new Date())),
  );
  protected readonly summary = computed(() => summarize(this.plays()));
  protected readonly tiles = computed(() => {
    const summary = this.summary();
    return [
      { label: 'Plays', value: String(summary.plays), note: `of ${countOf(summary.games, 'game')}` },
      rateTile(summary.wins),
      ...(summary.coop.of > 0 ? [coopTile(summary.coop)] : []),
      timeTile(summary),
    ];
  });
  protected readonly periods = computed(() => overTime(this.plays(), this.state.filters(), playedOnFor(new Date())));
  protected readonly yearly = computed(() => this.periods()[0]?.key.length === 4);
  private readonly params = computed(() => toParams(forStats(this.state.filters())));

  protected readonly games = computed(() => byGame(this.plays()));
  protected readonly mostPlayed = computed<Bar[]>(() => {
    const games = this.games();
    return (this.allGames() ? games : games.slice(0, TOP)).map(game => ({
      key: game.key,
      name: game.name,
      value: String(game.plays),
      share: game.plays / games[0].plays,
      label: `${game.name}, ${countOf(game.plays, 'play')}`,
      ...gameLink(game, this.params()),
    }));
  });
  protected readonly rates = computed(() => winRates(this.games()));
  protected readonly rateBars = computed<Bar[]>(() => {
    const { games } = this.rates();
    return (this.allRates() ? games : games.slice(0, TOP)).map(game => ({
      key: game.key,
      name: game.name,
      note: `${game.wins.won} of ${game.wins.of}`,
      value: `${percent(game.wins)}%`,
      share: game.wins.won / game.wins.of,
      label: `${game.name}, won ${game.wins.won} of ${game.wins.of}, ${percent(game.wins)}%`,
      ...gameLink(game, this.params()),
    }));
  });
  protected readonly tooFew = computed(() => {
    const { tooFew } = this.rates();
    return `${countOf(tooFew, 'game has', 'games have')} fewer than ${MIN_RESULTS} results, so ${tooFew === 1 ? 'it isn’t' : 'they aren’t'} compared.`;
  });
  protected readonly dates = computed(() => {
    const { range, from, to } = this.params() as { range?: string; from?: string; to?: string };
    return { range, from, to };
  });
  protected readonly rivals = computed(() =>
    this.friends
      .friends()
      .map(friend => ({ friend, record: headToHead(this.plays(), `u${friend.friendId}`, this.stats.people()) }))
      .filter(({ record }) => record.plays > 0)
      .sort((a, b) => b.record.plays - a.record.plays || a.friend.friendName.localeCompare(b.friend.friendName))
      .map(({ friend, record }) => ({
        id: friend.friendId,
        name: friend.friendName,
        plays: countOf(record.plays, 'play') + ' together',
        wins: record.wins.of > 0 ? `You won ${record.wins.me}, they won ${record.wins.them}` : 'No results yet',
      })),
  );
}
