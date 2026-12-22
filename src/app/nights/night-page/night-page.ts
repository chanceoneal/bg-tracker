import { Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';

import { FriendsService, failureText } from '../../friends/friends.service';
import { GameThumbComponent } from '../../plays/game-thumb';
import { ui } from '../../plays/ui';
import { AuthService } from '../../services/auth.service';
import { PageTitle } from '../../shell/page-title';
import { BringGamesComponent } from '../bring-games';
import { listNames, nightTitle } from '../night-text';
import { NightGame, NightPerson } from '../night.types';
import { NightsService, Who } from '../nights.service';
import { PeopleChooserComponent } from '../people-chooser';
import { shelfOwner } from '../picker';
import { SharePromptComponent } from '../share-prompt';
import { TableService } from '../table.service';

/** `/night/:id`: who's there, whose house it is, the games brought and what is being played. Everyone there can change it. */
@Component({
  selector: 'app-night-page',
  imports: [RouterLink, GameThumbComponent, PeopleChooserComponent, SharePromptComponent, BringGamesComponent],
  providers: [TableService],
  template: `
    <div [class]="ui.narrow">
      @if (table.night(); as night) {
        <app-share-prompt [night]="night" />

        <a [routerLink]="['/night', night.id, 'pick']" [class]="ui.primary"><i class="fa-solid fa-dice" aria-hidden="true"></i>Find a game</a>
        @if (table.games(); as games) {
          <p class="mt-2 text-center text-[13px]" [class]="ui.muted">{{ games.length }} {{ games.length === 1 ? 'game' : 'games' }} tonight</p>
        }
        @if (shelfHidden(); as name) {
          <p class="mt-2 rounded-[10px] bg-amber-100 px-3 py-2 text-[13px] text-amber-900 dark:bg-amber-500/15 dark:text-amber-300">
            {{ name }}’s shelf isn’t shown to you, so only games people brought are here.
          </p>
        }

        @if (night.plays.length > 0) {
          <h2 [class]="ui.heading">Tonight</h2>
          <ul [class]="ui.card">
            @for (play of night.plays; track play.id) {
              <li [class]="ui.row">
                <app-game-thumb [bggId]="play.bggId" />
                <span class="min-w-0 flex-1">
                  <span class="block font-semibold wrap-anywhere">{{ play.gameName }}</span>
                  <span class="block text-[13px]" [class]="ui.muted">
                    {{ play.status === 'finished' ? 'Played' : 'Playing now' }} · logged by {{ play.userId === me ? 'you' : play.loggedBy }}
                  </span>
                </span>
              </li>
            }
          </ul>
        }

        <h2 [class]="ui.heading">Who’s here · {{ night.people.length }}</h2>
        <ul [class]="ui.card">
          @for (person of night.people; track person.id) {
            <li [class]="ui.row">
              <span class="grid size-9 flex-none place-items-center rounded-full bg-blue-100 font-bold text-blue-700 dark:bg-blue-600/20 dark:text-blue-400" aria-hidden="true">
                {{ person.name.charAt(0).toUpperCase() }}
              </span>
              <span class="min-w-0 flex-1">
                @if (person.userId && person.userId !== me && nights.shown().has(person.userId)) {
                  <a [routerLink]="['/friends', person.userId]" class="font-semibold wrap-anywhere text-blue-600 dark:text-blue-400">{{ person.name }}</a>
                } @else {
                  <span class="font-semibold wrap-anywhere">{{ person.name }}</span>
                }
                <span class="block text-[13px]" [class]="ui.muted">{{ note(person) }}</span>
              </span>
              @if (canAsk(person)) {
                <button type="button" [class]="ui.secondary" class="px-3 text-sm" [disabled]="busy()" [attr.aria-label]="'Add ' + person.name + ' as a friend'"
                  (click)="run(friends.request(person.name), true)">Add friend</button>
              }
              @if (person.userId !== me) {
                <button type="button" class="grid size-11 flex-none cursor-pointer place-items-center text-gray-500 dark:text-gray-400"
                  [disabled]="busy()" [attr.aria-label]="'Remove ' + person.name" (click)="remove(person)">
                  <i class="fa-solid fa-xmark" aria-hidden="true"></i>
                </button>
              }
            </li>
          }
          <li>
            @if (adding()) {
              <div class="p-3.5">
                <app-people-chooser [chosen]="night.people" (add)="add($event)" />
                <button type="button" [class]="ui.quiet" class="mt-1" (click)="adding.set(false)">Done adding</button>
              </div>
            } @else {
              <button type="button" class="flex min-h-12 w-full cursor-pointer items-center gap-3 px-3.5 font-semibold text-blue-600 dark:text-blue-400" (click)="adding.set(true)">
                <i class="fa-solid fa-plus" aria-hidden="true"></i>Add people
              </button>
            }
          </li>
        </ul>
        @if (uncounted(); as names) {
          <p class="mt-2 text-[13px] wrap-anywhere" [class]="ui.muted">{{ names }} games and ratings aren’t counted here.</p>
        }
        <app-share-prompt [night]="night" [settled]="true" class="block" [class.hidden]="nights.me(night)?.sharesLists === null" />

        <h2 [class]="ui.heading">Host</h2>
        <div class="flex flex-wrap gap-2" role="group" aria-label="Host">
          @for (option of hosts(); track option.userId) {
            <button type="button" [class]="ui.chip + ' ' + (option.userId === night.hostUserId ? ui.chipOn : ui.chipOff)" [disabled]="busy()"
              [attr.aria-pressed]="option.userId === night.hostUserId" (click)="run(nights.setHost(night, option.userId))">{{ option.name }}</button>
          }
        </div>

        <h2 [class]="ui.heading">Games brought · {{ night.games.length }}</h2>
        @if (night.games.length > 0) {
          <ul [class]="ui.card">
            @for (game of night.games; track game.id) {
              <li [class]="ui.row">
                <app-game-thumb [bggId]="game.bggId" />
                <span class="min-w-0 flex-1">
                  <span class="block font-semibold wrap-anywhere">{{ game.name }}</span>
                  @if (from(game); as text) { <span class="block text-[13px]" [class]="ui.muted">{{ text }}</span> }
                </span>
                <button type="button" class="grid size-11 flex-none cursor-pointer place-items-center text-gray-500 dark:text-gray-400"
                  [disabled]="busy()" [attr.aria-label]="'Take ' + game.name + ' off the list'" (click)="run(nights.unbring([game]))">
                  <i class="fa-solid fa-xmark" aria-hidden="true"></i>
                </button>
              </li>
            }
          </ul>
        }
        @if (bringing()) {
          <div class="mt-3">
            @if (table.table(); as data) { <app-bring-games [table]="data" /> }
            <button type="button" [class]="ui.quiet" class="mt-1" (click)="bringing.set(false)">Done</button>
          </div>
        } @else {
          <button type="button" [class]="ui.quiet" class="mt-1" (click)="bringing.set(true)">
            <i class="fa-solid fa-plus mr-2" aria-hidden="true"></i>Add games people brought
          </button>
        }

        <div class="mt-6 flex flex-col gap-2">
          <button type="button" [class]="ui.secondary" [disabled]="busy()" (click)="end()">End game night</button>
          <button type="button" [class]="ui.danger" [disabled]="busy()" (click)="leave()">Leave game night</button>
        </div>
        @if (error()) {
          <p [class]="ui.error" role="alert">{{ error() }}</p>
        }
      } @else if (table.night() === null) {
        <p class="rounded-[14px] border border-dashed px-4 py-6 text-center text-[13px] border-gray-300 dark:border-gray-700" [class]="ui.muted">
          This game night is over, or you’re no longer there.
        </p>
        <a routerLink="/play" [class]="ui.quiet" class="mt-2">Back to Play</a>
      }
    </div>
  `,
})
export class NightPageComponent {
  protected readonly nights = inject(NightsService);
  protected readonly friends = inject(FriendsService);
  protected readonly table = inject(TableService);
  private readonly router = inject(Router);
  protected readonly me = inject(AuthService).user()?.id ?? '';
  protected readonly ui = ui;
  protected readonly adding = signal(false);
  protected readonly bringing = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal('');

  protected readonly hosts = computed<{ userId: string | null; name: string }[]>(() => [
    ...(this.table.night()?.people ?? []).filter(p => p.userId).map(p => ({ userId: p.userId, name: p.userId === this.me ? 'You' : p.name })),
    { userId: null, name: 'Host has no account' },
  ]);
  private readonly unseen = computed(() => {
    const night = this.table.night();
    return night ? this.nights.strangers(night).filter(p => !this.nights.shown().has(p.userId!)) : [];
  });
  /** "Priya’s", "Priya’s and Jordan’s". */
  protected readonly uncounted = computed(() => listNames(this.unseen().map(p => `${p.name}’s`)));
  /** Whose shelf the night plays from, when this phone may not see it. */
  protected readonly shelfHidden = computed(() => {
    const night = this.table.night();
    if (!night) return null;
    const owner = shelfOwner(night);
    if (owner === this.me || this.nights.shown().has(owner)) return null;
    return night.people.find(p => p.userId === owner)?.name ?? 'The host';
  });

  constructor() {
    this.nights.watch();
    inject(PageTitle).follow(computed(() => (this.table.night() ? nightTitle(this.table.night()!, this.me) : null)));
  }

  protected note(person: NightPerson): string {
    if (person.userId === null) return 'Guest';
    if (person.userId === this.me) return 'You';
    const status = this.friends.links()?.find(l => l.friendId === person.userId)?.status;
    if (status === 'friends') return 'Friend';
    const request = status === 'outgoing' ? ' · asked to be friends' : status === 'incoming' ? ' · wants to be friends' : '';
    return (this.nights.shown().has(person.userId) ? 'Shows their games tonight' : 'Hasn’t shown their games') + request;
  }

  protected canAsk(person: NightPerson): boolean {
    if (person.userId === null || person.userId === this.me) return false;
    const status = this.friends.links()?.find(l => l.friendId === person.userId)?.status;
    return status !== 'friends' && status !== 'outgoing';
  }

  protected from(game: NightGame): string {
    const owner = this.table.night()?.people.find(p => p.userId !== null && p.userId === game.ownerId);
    return owner ? (owner.userId === this.me ? 'From your shelf' : `From ${owner.name}’s shelf`) : '';
  }

  protected add(who: Who): Promise<void> {
    return this.run(this.nights.addPerson(this.table.night()!, who));
  }

  protected remove(person: NightPerson): Promise<void> {
    const account = person.userId ? ' They won’t see this game night any more.' : '';
    if (!confirm(`Remove ${person.name}?${account}`)) return Promise.resolve();
    return this.run(this.nights.removePerson(this.table.night()!, person));
  }

  protected async end(): Promise<void> {
    if (!confirm('End this game night for everyone? Plays stay in your history.')) return;
    await this.run(this.nights.end(this.table.night()!).then(() => this.router.navigate(['/play'], { replaceUrl: true })));
  }

  protected async leave(): Promise<void> {
    if (!confirm('Leave this game night? Someone there has to add you to come back.')) return;
    await this.run(this.nights.leave(this.table.night()!).then(() => this.router.navigate(['/play'], { replaceUrl: true })));
  }

  protected async run(action: Promise<unknown>, online = false): Promise<void> {
    this.busy.set(true);
    this.error.set('');
    try {
      await action;
    } catch (err) {
      this.error.set(online ? failureText(err) : err instanceof Error ? err.message : 'The change couldn’t be saved. Try again.');
    } finally {
      this.busy.set(false);
    }
  }
}
