import { Component, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';

import { nightTitle } from '../../nights/night-text';
import { NightsService } from '../../nights/nights.service';
import { AuthService } from '../../services/auth.service';
import { GameThumbComponent } from '../game-thumb';
import { Clock } from '../clock';
import { playerNames, resultText, runningText, shortDate } from '../play-summary';
import { PlaysService, RecentGame } from '../plays.service';
import { ui } from '../ui';

/** `/play`, the home screen: plays in progress, starting a play, and recent plays. */
@Component({
  selector: 'app-play-tab',
  imports: [RouterLink, GameThumbComponent],
  template: `
    <div class="nav:max-w-[900px]">
      @if (plays.inProgress().length > 0) {
        <h2 [class]="ui.heading">In progress</h2>
        <ul [class]="ui.card">
          @for (play of plays.inProgress(); track play.id) {
            <li class="border-b border-gray-200 last:border-b-0 dark:border-gray-700">
              <a [routerLink]="['/play', play.id]" class="flex min-h-14 items-center gap-3 px-3.5 py-2">
                <app-game-thumb [bggId]="play.bggId" />
                <span class="min-w-0 flex-1">
                  <span class="block font-semibold wrap-anywhere">{{ play.gameName }}</span>
                  <span class="block text-[13px]" [class]="ui.muted">{{ names(play) }}</span>
                </span>
                <span class="flex-none text-right text-[13px] font-semibold tabular-nums text-blue-600 dark:text-blue-400">
                  {{ running(play) }}
                </span>
              </a>
            </li>
          }
        </ul>
      }

      @for (night of nights.open(); track night.id) {
        <a [routerLink]="['/night', night.id]" [class]="ui.primary" class="mt-4 min-h-14!">
          <i class="fa-solid fa-dice" aria-hidden="true"></i>
          <span class="min-w-0 wrap-anywhere">{{ title(night, me) }} · {{ night.people.length }} {{ night.people.length === 1 ? 'person' : 'people' }}</span>
          <i class="fa-solid fa-chevron-right text-xs" aria-hidden="true"></i>
        </a>
      } @empty {
        <a routerLink="/night/new" [class]="ui.primary" class="mt-4">
          <i class="fa-solid fa-dice" aria-hidden="true"></i>Start game night
        </a>
      }
      <a routerLink="/play/new" [class]="ui.secondary" class="mt-2 min-h-12!">
        <i class="fa-solid fa-plus" aria-hidden="true"></i>Log a play
      </a>

      @for (pair of plays.duplicates().slice(0, 3); track pair.theirs.id + (pair.mine ?? pair.other)!.id) {
        <a [routerLink]="['/plays/compare', (pair.mine ?? pair.other)!.id, pair.theirs.id]"
          class="mt-3 flex min-h-12 items-center gap-2.5 rounded-[10px] bg-amber-100 px-3 py-2 text-[13px] text-amber-900 dark:bg-amber-500/15 dark:text-amber-300">
          <i class="fa-solid fa-clone" aria-hidden="true"></i>
          <span class="min-w-0 flex-1 wrap-anywhere">{{ pair.mine ? 'You' : pair.other!.loggedBy }} and {{ pair.theirs.loggedBy }} both logged {{ pair.theirs.gameName }}</span>
          <b class="underline">Compare</b>
        </a>
      }

      @if (plays.recentGames().length > 0) {
        <h2 [class]="ui.heading">Played recently</h2>
        <ul [class]="ui.card" class="nav:grid nav:grid-cols-2">
          @for (game of plays.recentGames(); track game.bggId ?? game.placeholderId) {
            <li class="border-b border-gray-200 last:border-b-0 dark:border-gray-700">
              <button type="button" class="flex min-h-14 w-full cursor-pointer items-center gap-3 px-3.5 py-2 text-left"
                [attr.aria-label]="'Log a play of ' + game.gameName" (click)="start(game)">
                <app-game-thumb [bggId]="game.bggId" />
                <span class="min-w-0 flex-1 font-semibold wrap-anywhere">{{ game.gameName }}</span>
                <i class="fa-solid fa-play text-blue-600 dark:text-blue-400" aria-hidden="true"></i>
              </button>
            </li>
          }
        </ul>
      }

      <h2 [class]="ui.heading">Recent plays</h2>
      @if (plays.recent().length > 0) {
        <!-- A list on phones, a table from the side menu's width up. -->
        <ul [class]="ui.card" class="nav:hidden">
          @for (play of plays.recent(); track play.id) {
            <li class="border-b border-gray-200 last:border-b-0 dark:border-gray-700">
              <a [routerLink]="['/plays', play.id]" class="flex min-h-14 items-center gap-3 px-3.5 py-2">
                <app-game-thumb [bggId]="play.bggId" />
                <span class="min-w-0 flex-1">
                  <span class="block font-semibold wrap-anywhere">{{ play.gameName }}</span>
                  <span class="block text-[13px]" [class]="ui.muted">{{ date(play.playedOn) }} · {{ result(play) ?? names(play) }}</span>
                  @if (play.loggedBy) {
                    <span class="block text-[13px]" [class]="ui.muted">Logged by {{ play.loggedBy }}</span>
                  }
                </span>
              </a>
            </li>
          }
        </ul>
        <table [class]="ui.card" class="hidden w-full border-separate border-spacing-0 text-left nav:table">
          <thead>
            <tr class="text-[13px]" [class]="ui.muted">
              <th class="px-3.5 py-2.5 font-semibold">Date</th>
              <th class="px-3.5 py-2.5 font-semibold">Game</th>
              <th class="px-3.5 py-2.5 font-semibold">Players</th>
              <th class="px-3.5 py-2.5 font-semibold">Result</th>
            </tr>
          </thead>
          <tbody>
            @for (play of plays.recent(); track play.id) {
              <tr class="border-t border-gray-200 dark:border-gray-700">
                <td class="border-t border-gray-200 px-3.5 py-2.5 whitespace-nowrap dark:border-gray-700">{{ date(play.playedOn) }}</td>
                <td class="border-t border-gray-200 px-3.5 py-2.5 dark:border-gray-700">
                  <a [routerLink]="['/plays', play.id]" class="font-semibold text-blue-600 dark:text-blue-400">{{ play.gameName }}</a>
                  @if (play.loggedBy) {
                    <span class="block text-[13px]" [class]="ui.muted">Logged by {{ play.loggedBy }}</span>
                  }
                </td>
                <td class="border-t border-gray-200 px-3.5 py-2.5 dark:border-gray-700">{{ names(play) }}</td>
                <td class="border-t border-gray-200 px-3.5 py-2.5 dark:border-gray-700">{{ result(play) ?? '—' }}</td>
              </tr>
            }
          </tbody>
        </table>
      } @else {
        <p class="rounded-[14px] border border-dashed px-4 py-6 text-center text-[13px] border-gray-300 dark:border-gray-700" [class]="ui.muted">
          No plays yet. Log one when you next play.
        </p>
      }
      @if (error()) {
        <p [class]="ui.error" role="alert">{{ error() }}</p>
      }
    </div>
  `,
})
export class PlayTabComponent {
  protected readonly plays = inject(PlaysService);
  protected readonly nights = inject(NightsService);
  protected readonly me = inject(AuthService).user()?.id ?? '';
  protected readonly title = nightTitle;
  private readonly router = inject(Router);
  protected readonly ui = ui;
  protected readonly now = inject(Clock).now();
  protected readonly error = signal('');

  protected names = playerNames;
  protected result = resultText;
  protected date = shortDate;
  protected running(play: Parameters<typeof runningText>[0]): string {
    return runningText(play, this.now());
  }

  protected async start(game: RecentGame): Promise<void> {
    this.error.set('');
    try {
      const target = game.bggId !== null ? { bggId: game.bggId } : { placeholderId: game.placeholderId! };
      const id = await this.plays.start(target, game.gameName);
      await this.router.navigate(['/play', id]);
    } catch {
      this.error.set('The play couldn’t be started. Try again.');
    }
  }
}
