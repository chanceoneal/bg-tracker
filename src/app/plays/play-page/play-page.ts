import { Component, Injector, computed, inject, runInInjectionContext, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';

import { PageTitle } from '../../shell/page-title';
import { PhotosEditorComponent } from '../editors/photos-editor';
import { PlayersEditorComponent } from '../editors/players-editor';
import { ResultEditorComponent } from '../editors/result-editor';
import { ScoresEditorComponent } from '../editors/scores-editor';
import { TimesEditorComponent } from '../editors/times-editor';
import { GameThumbComponent } from '../game-thumb';
import { SharedPlayComponent } from '../shared-play';
import { shortDate } from '../play-summary';
import { PlaysService } from '../plays.service';
import { TurnTimesComponent } from '../turn-times';
import { ui } from '../ui';

const MAX_NOTES = 2000;

/** `/plays/:id`: a saved play, with every part editable in place, or one a friend shared, read-only. */
@Component({
  selector: 'app-play-page',
  imports: [
    RouterLink,
    GameThumbComponent,
    PlayersEditorComponent,
    ScoresEditorComponent,
    ResultEditorComponent,
    TimesEditorComponent,
    PhotosEditorComponent,
    SharedPlayComponent,
    TurnTimesComponent,
  ],
  template: `
    @let p = play();
    <div [class]="ui.narrow">
      @if (shared(); as shared) {
        <app-shared-play [play]="shared" />
      } @else if (missing()) {
        <p class="rounded-[14px] border border-dashed px-4 py-6 text-center text-[13px] border-gray-300 dark:border-gray-700" [class]="ui.muted">
          This play isn’t on this device.
        </p>
        <a routerLink="/play" [class]="ui.quiet" class="mt-2">Back to Play</a>
      } @else if (p) {
        <div class="flex items-center gap-3">
          <app-game-thumb [bggId]="p.bggId" />
          <div class="min-w-0 flex-1">
            @if (p.bggId !== null) {
              <a [routerLink]="['/games', p.bggId]" class="text-lg font-bold wrap-anywhere text-blue-600 dark:text-blue-400">{{ p.gameName }}</a>
            } @else {
              <a [routerLink]="['/games/p', p.placeholderId]" class="text-lg font-bold wrap-anywhere text-blue-600 dark:text-blue-400">{{ p.gameName }}</a>
            }
            <p class="text-[13px]" [class]="ui.muted">{{ date(p.playedOn) }}@if (p.status === 'in_progress') { · in progress }</p>
          </div>
          <a [routerLink]="['/play/new']" [queryParams]="{ for: p.id }" [class]="ui.secondary" class="flex-none text-sm">Change game</a>
        </div>

        <h2 [class]="ui.heading">Players</h2>
        <app-players-editor [play]="p" [renamable]="true" />
        <h2 [class]="ui.heading">Scores</h2>
        <app-scores-editor [play]="p" />
        <app-result-editor [play]="p" />
        <h2 [class]="ui.heading">Times</h2>
        <app-times-editor [play]="p" />
        <app-turn-times [play]="p" />
        <h2 [class]="ui.heading">Photos</h2>
        <app-photos-editor [playId]="p.id" />
        <h2 [class]="ui.heading"><label for="play-notes">Notes</label></h2>
        <textarea id="play-notes" rows="3" [maxLength]="maxNotes" [class]="ui.input" class="w-full py-2"
          [value]="p.notes ?? ''" (change)="setNotes($event)"></textarea>

        <button type="button" [class]="ui.danger" class="mt-6 w-full" [disabled]="busy()" (click)="delete()">
          <i class="fa-solid fa-trash" aria-hidden="true"></i>Delete play
        </button>
        @if (error()) {
          <p [class]="ui.error" role="alert">{{ error() }}</p>
        }
      }
    </div>
  `,
})
export class PlayPageComponent {
  private readonly plays = inject(PlaysService);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  protected readonly ui = ui;
  protected readonly maxNotes = MAX_NOTES;
  protected readonly date = shortDate;
  protected readonly busy = signal(false);
  protected readonly error = signal('');

  private readonly id = toSignal(inject(ActivatedRoute).paramMap.pipe(map(params => params.get('id') ?? '')), { initialValue: '' });
  private readonly source = computed(() => {
    const id = this.id();
    return untracked(() => runInInjectionContext(this.injector, () => this.plays.play(id)));
  });
  protected readonly play = computed(() => this.source()());

  /** Someone else's play, when it isn't the user's own. */
  private readonly sharedSource = this.plays.sharedPlay(() => this.id());
  protected readonly shared = computed(() => (this.play() === null ? this.sharedSource() : null));
  protected readonly missing = computed(() => this.play() === null && this.sharedSource() === null);

  constructor() {
    inject(PageTitle).follow(computed(() => (this.play() ?? this.shared())?.gameName ?? null));
  }

  protected async setNotes(event: Event): Promise<void> {
    const text = (event.target as HTMLTextAreaElement).value.trim().slice(0, MAX_NOTES);
    try {
      await this.plays.update(this.id(), play => ({ ...play, notes: text || null }));
    } catch {
      this.error.set('The notes couldn’t be saved. Try again.');
    }
  }

  protected async delete(): Promise<void> {
    if (this.busy() || !confirm('Delete this play? This can’t be undone.')) return;
    this.busy.set(true);
    try {
      await this.plays.delete(this.id());
      await this.router.navigate(['/play'], { replaceUrl: true });
    } catch {
      this.error.set('The play couldn’t be deleted. Try again.');
    } finally {
      this.busy.set(false);
    }
  }
}
