import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';

import { PlayMarksService } from '../../plays/play-marks.service';
import { shortDate } from '../../plays/play-summary';
import { PlaysService } from '../../plays/plays.service';
import { ui } from '../../plays/ui';
import { NetworkService } from '../../sync/network.service';
import { FriendsService, Invite, failureText } from '../friends.service';
import { FriendLink } from '../friends.types';

/** `/friends`: requests, friends, adding someone by username or invite link, and hidden plays. */
@Component({
  selector: 'app-friends-page',
  imports: [RouterLink],
  template: `
    <div [class]="ui.narrow">
      @if (friends.incoming().length > 0) {
        <h2 [class]="ui.heading">Requests</h2>
        <ul [class]="ui.card">
          @for (link of friends.incoming(); track link.id) {
            <li [class]="ui.row" class="flex-wrap">
              <span class="min-w-0 flex-1">
                <span class="block font-semibold wrap-anywhere">{{ link.friendName }}</span>
                <span class="block text-[13px]" [class]="ui.muted">wants to be friends</span>
              </span>
              <button type="button" [class]="ui.secondary" [disabled]="busy()" [attr.aria-label]="'Accept ' + link.friendName"
                (click)="run(accept(link))">Accept</button>
              <button type="button" [class]="ui.danger" class="px-1" [disabled]="busy()" [attr.aria-label]="'Decline ' + link.friendName"
                (click)="run(decline(link))">Decline</button>
            </li>
          }
        </ul>
      }

      <h2 [class]="ui.heading">Friends</h2>
      @if (friends.friends().length > 0) {
        <ul [class]="ui.card">
          @for (link of friends.friends(); track link.id) {
            <li class="border-b border-gray-200 last:border-b-0 dark:border-gray-700">
              <a [routerLink]="['/friends', link.friendId]" class="flex min-h-14 items-center gap-3 px-3.5 py-2">
                <span class="grid size-9 flex-none place-items-center rounded-full bg-blue-100 font-bold text-blue-700 dark:bg-blue-600/20 dark:text-blue-400" aria-hidden="true">
                  {{ link.friendName.charAt(0).toUpperCase() }}
                </span>
                <span class="min-w-0 flex-1 font-semibold wrap-anywhere">{{ link.friendName }}</span>
                <i class="fa-solid fa-chevron-right text-xs" [class]="ui.muted" aria-hidden="true"></i>
              </a>
            </li>
          }
        </ul>
        <a routerLink="/friends/want-to-play" [class]="ui.quiet" class="mt-1">
          <i class="fa-solid fa-heart mr-2" aria-hidden="true"></i>Want to Play together
        </a>
      } @else if (friends.links()) {
        <p class="rounded-[14px] border border-dashed px-4 py-6 text-center text-[13px] border-gray-300 dark:border-gray-700" [class]="ui.muted">
          No friends yet. Plays you log reach the friends who were in them.
        </p>
      }

      @if (friends.outgoing().length > 0) {
        <h2 [class]="ui.heading">Waiting for an answer</h2>
        <ul [class]="ui.card">
          @for (link of friends.outgoing(); track link.id) {
            <li [class]="ui.row">
              <span class="min-w-0 flex-1 font-semibold wrap-anywhere">{{ link.friendName }}</span>
              <button type="button" [class]="ui.danger" class="px-1" [disabled]="busy()"
                [attr.aria-label]="'Cancel your request to ' + link.friendName" (click)="run(decline(link))">Cancel</button>
            </li>
          }
        </ul>
      }

      <h2 [class]="ui.heading">Add a friend</h2>
      @if (!online()) {
        <p class="mb-2 text-[13px]" [class]="ui.muted">You’re offline. Adding and removing friends needs a connection.</p>
      }
      <form class="flex gap-2" (submit)="$event.preventDefault(); ask()">
        <input #name [class]="ui.input" class="min-w-0 flex-1" placeholder="Their exact username" aria-label="Their exact username"
          maxlength="30" autocomplete="off" autocapitalize="none" spellcheck="false" [value]="username()" (input)="username.set(name.value)" />
        <button type="submit" [class]="ui.secondary" [disabled]="busy() || !username().trim()">Ask</button>
      </form>
      @if (invite(); as current) {
        <div class="mt-3 p-3.5" [class]="ui.card">
          <p class="text-[13px]" [class]="ui.muted">Anyone who opens this link can become your friend. It works until {{ until(current) }}.</p>
          <input [class]="ui.input" class="mt-2 w-full text-[13px]" readonly aria-label="Invite link" [value]="url(current)" (focus)="$any($event.target).select()" />
          <div class="mt-2 flex flex-wrap gap-2">
            <button type="button" [class]="ui.secondary" class="flex-1" (click)="share(current)">
              <i class="fa-solid" [class]="canShare ? 'fa-share-nodes' : 'fa-copy'" aria-hidden="true"></i>{{ canShare ? 'Share' : 'Copy' }}
            </button>
            <button type="button" [class]="ui.quiet" class="flex-1" [disabled]="busy()" (click)="showInvite(true)">Make a new link</button>
          </div>
        </div>
      } @else {
        <button type="button" [class]="ui.quiet" class="mt-1" [disabled]="busy()" (click)="showInvite(false)">
          <i class="fa-solid fa-link mr-2" aria-hidden="true"></i>Invite with a link
        </button>
      }
      <p class="mt-2 text-[13px]" role="status">{{ notice() }}</p>
      @if (error()) {
        <p [class]="ui.error" role="alert">{{ error() }}</p>
      }

      @if (hiddenPlays().length > 0) {
        <h2 [class]="ui.heading">Hidden plays</h2>
        <ul [class]="ui.card">
          @for (play of hiddenPlays(); track play.id) {
            <li [class]="ui.row">
              <a [routerLink]="['/plays', play.id]" class="min-w-0 flex-1">
                <span class="block font-semibold wrap-anywhere">{{ play.gameName }}</span>
                <span class="block text-[13px]" [class]="ui.muted">{{ date(play.playedOn) }} · Logged by {{ play.loggedBy }}</span>
              </a>
              <button type="button" [class]="ui.secondary" class="text-sm" [attr.aria-label]="'Put ' + play.gameName + ' back in your history'"
                (click)="run(marks.show(play.id))">Put back</button>
            </li>
          }
        </ul>
      }
    </div>
  `,
})
export class FriendsPageComponent {
  protected readonly friends = inject(FriendsService);
  protected readonly marks = inject(PlayMarksService);
  private readonly plays = inject(PlaysService);
  protected readonly online = inject(NetworkService).online;
  protected readonly ui = ui;
  protected readonly date = shortDate;
  protected readonly canShare = typeof navigator.share === 'function';
  protected readonly username = signal('');
  protected readonly invite = signal<Invite | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly notice = signal('');
  protected readonly hiddenPlays = computed(() => {
    const hidden = this.marks.hidden();
    return (this.plays.allShared() ?? []).filter(p => hidden.has(p.id)).sort((a, b) => b.playedOn.localeCompare(a.playedOn));
  });

  protected accept = (link: FriendLink) => this.friends.accept(link);
  protected decline = (link: FriendLink) => this.friends.decline(link);

  protected ask(): Promise<void> {
    const name = this.username().trim();
    if (!name || this.busy()) return Promise.resolve();
    return this.run(
      this.friends.request(name).then(() => {
        this.username.set('');
        this.notice.set(`Sent to ${name}.`);
      }),
    );
  }

  protected showInvite(renew: boolean): Promise<void> {
    return this.run(this.friends.invite(renew).then(invite => this.invite.set(invite)));
  }

  protected url(invite: Invite): string {
    return `${location.origin}/invite/${invite.token}`;
  }

  protected until(invite: Invite): string {
    return new Date(invite.expiresAt).toLocaleDateString(undefined, { day: 'numeric', month: 'long' });
  }

  protected async share(invite: Invite): Promise<void> {
    const url = this.url(invite);
    this.notice.set('');
    try {
      if (this.canShare) return await navigator.share({ title: 'Be my friend on BgTracker', url });
      await navigator.clipboard.writeText(url);
      this.notice.set('Link copied.');
    } catch (err) {
      // Closing the share sheet isn't a failure.
      if (!(err instanceof DOMException && err.name === 'AbortError')) this.error.set('The link couldn’t be shared. Copy it from the box above.');
    }
  }

  protected async run(action: Promise<unknown>): Promise<void> {
    this.busy.set(true);
    this.error.set('');
    this.notice.set('');
    try {
      await action;
    } catch (err) {
      this.error.set(failureText(err));
    } finally {
      this.busy.set(false);
    }
  }
}
