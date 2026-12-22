import { HttpErrorResponse } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';

import { failureText } from '../../friends/friends.service';
import { liveSignal } from '../../sync/live-signal';
import { onlyIn } from '../duplicates';
import { DuplicatesService } from '../duplicates.service';
import { PlayDetailsComponent } from '../play-details';
import { shortDate } from '../play-summary';
import { HistoryPlay } from '../play.types';
import { PlaysService } from '../plays.service';
import { ui } from '../ui';

/** `/plays/compare/:a/:b`: two copies of what looks like one play, to keep one of. */
@Component({
  selector: 'app-compare-page',
  imports: [RouterLink, PlayDetailsComponent],
  template: `
    <div class="mx-auto max-w-[760px]">
      @if (copies(); as copies) {
        <p [class]="ui.muted">These look like the same play of <b>{{ copies[0].play.gameName }}</b>. Which one do you want to keep?</p>
        <div class="grid gap-4 nav:grid-cols-2">
          @for (copy of copies; track copy.play.id) {
            <section [attr.aria-label]="copy.label">
              <h2 [class]="ui.heading">{{ copy.label }} · {{ date(copy.play.playedOn) }}</h2>
              <app-play-details [play]="copy.play" />
              @if (copy.photos > 0) {
                <p class="mt-1.5 text-[13px]" [class]="ui.muted">{{ copy.photos === 1 ? '1 photo' : copy.photos + ' photos' }}</p>
              }
              <button type="button" [class]="ui.primary" class="mt-2.5" [disabled]="busy()" (click)="keep(copy.play.id)">{{ copy.keep }}</button>
            </section>
          }
        </div>
        @if (lost(); as lost) {
          <p class="mt-4 text-[13px]" [class]="ui.muted">Only your copy has {{ lost }}. Keeping the other one deletes that.</p>
        }
        <button type="button" [class]="ui.quiet" class="mt-3" [disabled]="busy()" (click)="keepBoth()">They’re different plays</button>
      } @else if (loaded()) {
        <p class="rounded-[14px] border border-dashed px-4 py-6 text-center text-[13px] border-gray-300 dark:border-gray-700" [class]="ui.muted">
          There is only one copy of this play now.
        </p>
        <a routerLink="/play" [class]="ui.quiet" class="mt-2">Back to Play</a>
      }
      @if (error()) {
        <p [class]="ui.error" role="alert">{{ error() }}</p>
      }
    </div>
  `,
})
export class ComparePageComponent {
  private readonly plays = inject(PlaysService);
  private readonly duplicates = inject(DuplicatesService);
  private readonly router = inject(Router);
  protected readonly ui = ui;
  protected readonly date = shortDate;
  protected readonly busy = signal(false);
  protected readonly error = signal('');

  private readonly ids = toSignal(inject(ActivatedRoute).paramMap.pipe(map(p => [p.get('a'), p.get('b')])), { requireSync: true });
  private readonly photos = liveSignal(db => db.play_photos.toArray(), []);
  protected readonly loaded = computed(() => this.plays.plays() !== undefined && this.plays.allShared() !== undefined);
  private readonly pair = computed(() => {
    const ids = this.ids();
    return this.plays.duplicates().find(d => ids.includes((d.mine ?? d.other)!.id) && ids.includes(d.theirs.id)) ?? null;
  });
  protected readonly copies = computed(() => {
    const pair = this.pair();
    if (!pair) return null;
    const theirs = (play: typeof pair.theirs) => ({
      play: play as HistoryPlay, label: `Logged by ${play.loggedBy}`, keep: `Keep ${play.loggedBy}’s`, photos: play.photos.length,
    });
    const first = pair.mine
      ? { play: pair.mine, label: 'Logged by you', keep: 'Keep mine', photos: this.photos().filter(p => p.playId === pair.mine!.id).length }
      : theirs(pair.other!);
    return [first, theirs(pair.theirs)];
  });
  /** What the user's copy has and the other doesn't, "scores and 2 photos"; null for nothing. */
  protected readonly lost = computed(() => {
    const [mine, theirs] = this.copies() ?? [];
    if (!this.pair()?.mine || !mine) return null;
    const parts = onlyIn(mine.play, mine.photos, theirs.play);
    return parts.length === 0 ? null : parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
  });

  protected keep(id: string): Promise<void> {
    const pair = this.pair()!;
    const lost = this.lost();
    if (pair.mine && id !== pair.mine.id) {
      if (!confirm(`Delete your copy of this play?${lost ? ` Its ${lost} will be gone.` : ''} This can’t be undone.`)) return Promise.resolve();
      return this.run(() => this.duplicates.replaceMine(pair.mine!.id, id));
    }
    const dropped = id === pair.theirs.id ? pair.other! : pair.theirs;
    return this.run(() => this.duplicates.hide(dropped.id));
  }

  protected keepBoth(): Promise<void> {
    const [a, b] = this.copies()!;
    return this.run(() => this.duplicates.keepBoth(a.play.id, b.play.id));
  }

  private async run(action: () => Promise<void>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      await action();
      await this.router.navigate(['/play'], { replaceUrl: true });
    } catch (err) {
      const own = err instanceof Error && !(err instanceof HttpErrorResponse) && err.name === 'Error';
      this.error.set(own ? err.message : failureText(err));
    } finally {
      this.busy.set(false);
    }
  }
}
