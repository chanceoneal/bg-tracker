import { Component, Injector, computed, inject, input, runInInjectionContext, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';

import { PhotoThumbComponent } from '../photos/photo-thumb';
import { SyncStore } from '../sync/sync-store';
import { DbService } from '../sync/db.service';
import { RatingInputComponent } from './editors/rating-input';
import { GameThumbComponent } from './game-thumb';
import { PlayDetailsComponent } from './play-details';
import { PlayMarksService } from './play-marks.service';
import { shortDate } from './play-summary';
import { SharedPlay } from './play.types';
import { RatingsService } from './ratings.service';
import { ui } from './ui';

/** A play a friend logged. Only they can change it; the user can rate the game or hide the play. */
@Component({
  selector: 'app-shared-play',
  imports: [RouterLink, GameThumbComponent, PlayDetailsComponent, PhotoThumbComponent, RatingInputComponent],
  template: `
    @let p = play();
    <div class="flex items-center gap-3">
      <app-game-thumb [bggId]="p.bggId" />
      <div class="min-w-0 flex-1">
        @if (p.bggId !== null) {
          <a [routerLink]="['/games', p.bggId]" class="text-lg font-bold wrap-anywhere text-blue-600 dark:text-blue-400">{{ p.gameName }}</a>
        } @else {
          <span class="text-lg font-bold wrap-anywhere">{{ p.gameName }}</span>
        }
        <p class="text-[13px]" [class]="ui.muted">{{ date(p.playedOn) }} · Logged by {{ p.loggedBy }}</p>
      </div>
    </div>

    <h2 [class]="ui.heading">Players</h2>
    <app-play-details [play]="p" />

    @if (p.photos.length > 0) {
      <h2 [class]="ui.heading">Photos</h2>
      <div class="grid grid-cols-3 gap-2 nav:grid-cols-4">
        @for (photo of p.photos; track photo.id; let i = $index) {
          <app-photo-thumb class="aspect-square" [photo]="photo" [label]="'Board photo ' + (i + 1)" />
        }
      </div>
    }

    @if (p.bggId !== null) {
      <h2 [class]="ui.heading">Your rating of {{ p.gameName }}</h2>
      <app-rating-input [label]="'Your rating of ' + p.gameName" [value]="rating() ?? null" (changed)="rate($event)" />
    }

    <p class="mt-6 text-center text-[13px]" [class]="ui.muted">Only {{ p.loggedBy }} can change this play.</p>
    @if (hidden()) {
      <button type="button" [class]="ui.secondary" class="mt-2 w-full" (click)="setHidden(false)">Put back in my history</button>
    } @else {
      <button type="button" [class]="ui.danger" class="mt-2 w-full" (click)="setHidden(true)">Remove from my history</button>
    }
    @if (error()) {
      <p [class]="ui.error" role="alert">{{ error() }}</p>
    }
  `,
})
export class SharedPlayComponent {
  private readonly marks = inject(PlayMarksService);
  private readonly ratings = inject(RatingsService);
  private readonly store = inject(SyncStore);
  private readonly dbs = inject(DbService);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  readonly play = input.required<SharedPlay>();
  protected readonly ui = ui;
  protected readonly date = shortDate;
  protected readonly error = signal('');
  protected readonly hidden = computed(() => this.marks.hidden().has(this.play().id));
  private readonly bggId = computed(() => this.play().bggId);
  private readonly ratingSource = computed(() => {
    const bggId = this.bggId();
    return untracked(() => (bggId === null ? null : runInInjectionContext(this.injector, () => this.ratings.rating(bggId))));
  });
  protected readonly rating = computed(() => this.ratingSource()?.() ?? null);

  protected async rate(value: number | null): Promise<void> {
    const bggId = this.bggId()!;
    this.error.set('');
    try {
      const id = await this.ratings.idFor(bggId);
      const change = await this.ratings.change(this.dbs.current(), id, bggId, value);
      if (change) await this.store.apply([change]);
    } catch {
      this.error.set('The rating couldn’t be saved. Try again.');
    }
  }

  protected async setHidden(hidden: boolean): Promise<void> {
    this.error.set('');
    try {
      if (!hidden) return await this.marks.show(this.play().id);
      await this.marks.hide(this.play().id);
      await this.router.navigate(['/play'], { replaceUrl: true });
    } catch {
      this.error.set('The change couldn’t be saved. Try again.');
    }
  }
}
