import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';

import { buildRows, rowDetails, sortRows } from '../../collection/collection-rows';
import { LISTS, ListName } from '../../collection/collection.types';
import { BggCreditComponent } from '../../games/bgg-credit';
import { accountOf } from '../../plays/duplicates';
import { GameThumbComponent } from '../../plays/game-thumb';
import { GuestsService } from '../../plays/guests.service';
import { resultText, shortDate } from '../../plays/play-summary';
import { PlaysService } from '../../plays/plays.service';
import { ui } from '../../plays/ui';
import { HeadToHeadComponent } from '../../stats/head-to-head';
import { PageTitle } from '../../shell/page-title';
import { liveSignal } from '../../sync/live-signal';
import { NightsService } from '../../nights/nights.service';
import { FriendsService, failureText } from '../friends.service';

const SHOWN_PLAYS = 10;

/** `/friends/:id`: the lists of a friend, or of someone at a game night who shows theirs, and the plays you were both in. */
@Component({
  selector: 'app-friend-page',
  imports: [RouterLink, GameThumbComponent, BggCreditComponent, HeadToHeadComponent],
  template: `
    <div [class]="ui.narrow">
      @if (person(); as person) {
        @if (!friend()) {
          <p class="mb-3 text-[13px]" [class]="ui.muted">{{ person.friendName }} shows you these until the game night ends.</p>
        }
        <div role="group" [attr.aria-label]="person.friendName + '’s lists'"
          class="flex gap-[3px] rounded-[10px] border border-gray-200 bg-white p-[3px] dark:border-gray-700 dark:bg-gray-800">
          @for (tab of tabs(); track tab.name) {
            <button type="button" [attr.aria-pressed]="tab.name === list()" (click)="list.set(tab.name)"
              class="min-h-11 flex-1 cursor-pointer rounded-[7px] px-1 text-[13px]"
              [class]="tab.name === list() ? 'bg-blue-600 font-semibold text-white' : 'text-gray-500 dark:text-gray-400'">
              {{ tab.label }} · {{ tab.rows.length }}
            </button>
          }
        </div>
        @if (all().length > 0) {
          <input #needle type="search" [class]="ui.input" class="mt-3 w-full" placeholder="Filter by name" aria-label="Filter by name"
            autocomplete="off" [value]="filter()" (input)="filter.set(needle.value)" />
          <ul class="mt-3" [class]="ui.card">
            @for (row of rows(); track row.bggId) {
              <li class="border-b border-gray-200 last:border-b-0 dark:border-gray-700">
                <a [routerLink]="['/games', row.bggId]" class="flex min-h-14 items-center gap-3 px-3.5 py-2">
                  <app-game-thumb [bggId]="row.bggId" />
                  <span class="min-w-0 flex-1">
                    <span class="block font-semibold wrap-anywhere">{{ row.name }}</span>
                    <span class="block text-[13px]" [class]="ui.muted">{{ details(row) || '–' }}</span>
                  </span>
                </a>
              </li>
            } @empty {
              <li class="px-3.5 py-4 text-center text-[13px]" [class]="ui.muted">No games match.</li>
            }
          </ul>
        } @else {
          <p class="mt-3 rounded-[14px] border border-dashed px-4 py-6 text-center text-[13px] border-gray-300 dark:border-gray-700" [class]="ui.muted">
            Nothing on this list.
          </p>
        }

        <app-head-to-head [friendId]="id()" [name]="person.friendName" />
        <h2 [class]="ui.heading">Plays together · {{ together().length }}</h2>
        @if (together().length > 0) {
          <ul [class]="ui.card">
            @for (play of shownPlays(); track play.id) {
              <li class="border-b border-gray-200 last:border-b-0 dark:border-gray-700">
                <a [routerLink]="['/plays', play.id]" class="flex min-h-14 items-center gap-3 px-3.5 py-2">
                  <app-game-thumb [bggId]="play.bggId" />
                  <span class="min-w-0 flex-1">
                    <span class="block font-semibold wrap-anywhere">{{ play.gameName }}</span>
                    <span class="block text-[13px]" [class]="ui.muted">{{ date(play.playedOn) }}@if (result(play); as text) { · {{ text }}}</span>
                  </span>
                </a>
              </li>
            }
          </ul>
          @if (together().length > shownPlays().length) {
            <button type="button" [class]="ui.quiet" (click)="allPlays.set(true)">Show all</button>
          }
        }
        <app-bgg-credit class="mt-4" />
        @if (friend()) {
          <button type="button" [class]="ui.danger" class="mt-6 w-full" [disabled]="busy()" (click)="remove()">Remove friend</button>
        } @else if (asked()) {
          <p class="mt-6 text-center text-[13px]" [class]="ui.muted">You’ve asked {{ person.friendName }} to be friends.</p>
        } @else {
          <button type="button" [class]="ui.secondary" class="mt-6 w-full" [disabled]="busy()" (click)="ask(person.friendName)">Add friend</button>
        }
        @if (error()) {
          <p [class]="ui.error" role="alert">{{ error() }}</p>
        }
      } @else if (person() === null) {
        <p class="rounded-[14px] border border-dashed px-4 py-6 text-center text-[13px] border-gray-300 dark:border-gray-700" [class]="ui.muted">
          You’re not friends with this person.
        </p>
        <a routerLink="/friends" [class]="ui.quiet" class="mt-2">Back to Friends</a>
      }
    </div>
  `,
})
export class FriendPageComponent {
  private readonly friends = inject(FriendsService);
  private readonly plays = inject(PlaysService);
  private readonly nights = inject(NightsService);
  private readonly guests = inject(GuestsService);
  private readonly router = inject(Router);
  protected readonly ui = ui;
  protected readonly date = shortDate;
  protected readonly result = resultText;
  protected readonly details = rowDetails;
  protected readonly list = signal<ListName>('owned');
  protected readonly filter = signal('');
  protected readonly allPlays = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal('');

  protected readonly id = toSignal(inject(ActivatedRoute).paramMap.pipe(map(params => params.get('id') ?? '')), { initialValue: '' });
  /** `undefined` while loading, `null` for someone who isn't a friend. */
  protected readonly friend = computed(() =>
    this.friends.links() === undefined ? undefined : (this.friends.friends().find(link => link.friendId === this.id()) ?? null),
  );
  /** The friend, or someone at an open game night who shows their lists. */
  protected readonly person = computed(() => {
    const friend = this.friend();
    if (friend !== null) return friend;
    const open = this.nights.open();
    if (open === undefined) return undefined;
    const there = this.nights.shown().has(this.id()) ? open.flatMap(n => n.people).find(p => p.userId === this.id()) : undefined;
    return there ? { friendName: there.name } : null;
  });
  protected readonly asked = computed(() => this.friends.outgoing().some(link => link.friendId === this.id()));
  private readonly lists = liveSignal(async db => {
    const entries = await db.friend_entries.toArray();
    const games = await db.games.bulkGet([...new Set(entries.map(entry => entry.bggId))]);
    return { entries, games: new Map(games.flatMap(game => (game ? [[game.bggId, game] as const] : []))) };
  }, { entries: [], games: new Map() });
  protected readonly tabs = computed(() => {
    const { entries, games } = this.lists();
    const theirs = entries.filter(entry => entry.friendId === this.id());
    return LISTS.map(({ name, label }) => ({ name, label, rows: sortRows(buildRows(theirs, games, name), 'name', false) }));
  });
  protected readonly all = computed(() => this.tabs().find(tab => tab.name === this.list())!.rows);
  protected readonly rows = computed(() => {
    const needle = this.filter().trim().toLowerCase();
    return this.all().filter(row => row.name.toLowerCase().includes(needle));
  });
  protected readonly together = computed(() => {
    const [id, linked] = [this.id(), this.guests.linked()];
    return this.plays.history().filter(play => play.players.some(p => accountOf(p, '', linked) === id));
  });
  protected readonly shownPlays = computed(() => (this.allPlays() ? this.together() : this.together().slice(0, SHOWN_PLAYS)));

  constructor() {
    inject(PageTitle).follow(computed(() => this.person()?.friendName ?? null));
  }

  protected async ask(name: string): Promise<void> {
    this.busy.set(true);
    this.error.set('');
    try {
      await this.friends.request(name);
    } catch (err) {
      this.error.set(failureText(err));
    } finally {
      this.busy.set(false);
    }
  }

  protected async remove(): Promise<void> {
    const friend = this.friend();
    if (!friend || this.busy()) return;
    const question = `Remove ${friend.friendName}? You’ll stop seeing each other’s collections and new plays. Plays already shared stay.`;
    if (!confirm(question)) return;
    this.busy.set(true);
    this.error.set('');
    try {
      await this.friends.remove(friend);
      await this.router.navigate(['/friends'], { replaceUrl: true });
    } catch (err) {
      this.error.set(failureText(err));
    } finally {
      this.busy.set(false);
    }
  }
}
