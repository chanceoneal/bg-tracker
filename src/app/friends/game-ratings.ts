import { Component, computed, inject, input } from '@angular/core';

import { ui } from '../plays/ui';
import { liveSignal } from '../sync/live-signal';
import { FriendsService } from './friends.service';
import { FriendRating } from './friends.types';
import { Rating } from '../plays/play.types';

/** What the user and their friends rate a game: "You 8 · Sam 7". Nothing when nobody has. */
@Component({
  selector: 'app-game-ratings',
  template: `
    @if (ratings().length > 0) {
      <p class="my-3.5 text-[13px]" [class]="ui.muted">
        <span class="font-semibold">Ratings</span>
        @for (rating of ratings(); track $index) {
          &ngsp;·&ngsp;<span class="wrap-anywhere">{{ rating.name }}</span>&ngsp;<b class="text-gray-900 dark:text-gray-100">{{ rating.value }}</b>
        }
      </p>
    }
  `,
})
export class GameRatingsComponent {
  private readonly friends = inject(FriendsService);
  readonly bggId = input.required<number>();
  protected readonly ui = ui;
  private readonly all = liveSignal<{ mine: Rating[]; theirs: FriendRating[] }>(
    async db => ({ mine: await db.ratings.toArray(), theirs: await db.friend_ratings.toArray() }),
    { mine: [], theirs: [] },
  );
  protected readonly ratings = computed(() => {
    const bggId = this.bggId();
    const own = this.all().mine.filter(r => r.bggId === bggId).map(r => ({ name: 'You', value: r.rating }));
    // By friend, which leaves out people only at a game night with the user.
    const theirs = this.friends.friends().flatMap(friend =>
      this.all().theirs.filter(r => r.bggId === bggId && r.friendId === friend.friendId).map(r => ({ name: friend.friendName, value: r.rating })),
    );
    return [...own, ...theirs];
  });
}
