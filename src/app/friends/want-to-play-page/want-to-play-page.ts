import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';

import { CollectionEntry } from '../../collection/collection.types';
import { GameThumbComponent } from '../../plays/game-thumb';
import { ui } from '../../plays/ui';
import { liveSignal } from '../../sync/live-signal';
import { FriendsService } from '../friends.service';
import { FriendEntry } from '../friends.types';
import { wantTogether } from '../want-together';

/** `/friends/want-to-play`: games the user and their friends both want to play, for planning ahead. */
@Component({
  selector: 'app-want-to-play-page',
  imports: [RouterLink, GameThumbComponent],
  template: `
    <div [class]="ui.narrow">
      @if (games(); as games) {
        @if (games.length > 0) {
          <p class="mb-3 text-[13px]" [class]="ui.muted">On your Want to Play list and a friend’s.</p>
          <ul [class]="ui.card">
            @for (game of games; track game.bggId) {
              <li class="border-b border-gray-200 last:border-b-0 dark:border-gray-700">
                <a [routerLink]="['/games', game.bggId]" class="flex min-h-14 items-center gap-3 px-3.5 py-2">
                  <app-game-thumb [bggId]="game.bggId" />
                  <span class="min-w-0 flex-1">
                    <span class="block font-semibold wrap-anywhere">{{ game.name }}</span>
                    <span class="block text-[13px] wrap-anywhere" [class]="ui.muted">Wanted by {{ game.wantedBy.join(', ') }}</span>
                    <span class="block text-[13px] wrap-anywhere" [class]="ui.muted">{{ game.ownedBy.length ? 'Owned by ' + game.ownedBy.join(', ') : 'Nobody owns it' }}</span>
                  </span>
                </a>
              </li>
            }
          </ul>
        } @else {
          <p class="rounded-[14px] border border-dashed px-4 py-6 text-center text-[13px] border-gray-300 dark:border-gray-700" [class]="ui.muted">
            No games yet. When a game is on your Want to Play list and a friend’s, it shows here.
          </p>
        }
      }
    </div>
  `,
})
export class WantToPlayPageComponent {
  private readonly friends = inject(FriendsService);
  protected readonly ui = ui;
  private readonly lists = liveSignal<{ mine: CollectionEntry[]; theirs: FriendEntry[] } | undefined>(
    async db => ({ mine: await db.collection_entries.toArray(), theirs: await db.friend_entries.toArray() }),
    undefined,
  );
  protected readonly games = computed(() => {
    const lists = this.lists();
    return lists && this.friends.links() ? wantTogether(lists.mine, lists.theirs, this.friends.friends()) : undefined;
  });
}
