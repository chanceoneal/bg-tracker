import { Component, Injector, computed, effect, inject, runInInjectionContext, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';

import { NightsService } from '../../nights/nights.service';
import { PageTitle } from '../../shell/page-title';
import { Clock } from '../clock';
import { ClockEditorComponent } from '../editors/clock-editor';
import { PhotosEditorComponent } from '../editors/photos-editor';
import { PlayersEditorComponent } from '../editors/players-editor';
import { RatingInputComponent } from '../editors/rating-input';
import { ResultEditorComponent } from '../editors/result-editor';
import { ScoresEditorComponent } from '../editors/scores-editor';
import { TimesEditorComponent } from '../editors/times-editor';
import { GameThumbComponent } from '../game-thumb';
import { Play } from '../play.types';
import { applyResult, suggestWinners } from '../play-result';
import { playerNames, resultText } from '../play-summary';
import {
  finish,
  formatClock,
  formatMinutes,
  gameSeconds,
  isPaused,
  isStale,
  pause,
  phase,
  resume,
  setupSeconds,
  startGame,
  startSetup,
} from '../play-times';
import { PlaysService } from '../plays.service';
import { RatingsService } from '../ratings.service';
import { ui } from '../ui';

/** Which screen of the flow shows. `auto` follows the play's timers. */
type View = 'auto' | 'scores' | 'finish' | 'saved';

/**
 * `/play/:id`: players → Start setup → Start game → Finish → scores → result, rating, photos → Save.
 * Every step after choosing the game is optional: Save play on the first screen is the quickest log.
 */
@Component({
  selector: 'app-play-flow',
  imports: [
    RouterLink,
    GameThumbComponent,
    PlayersEditorComponent,
    ClockEditorComponent,
    ScoresEditorComponent,
    ResultEditorComponent,
    TimesEditorComponent,
    PhotosEditorComponent,
    RatingInputComponent,
  ],
  templateUrl: './play-flow.html',
})
export class PlayFlowComponent {
  private readonly plays = inject(PlaysService);
  private readonly ratings = inject(RatingsService);
  private readonly nights = inject(NightsService);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  protected readonly ui = ui;
  protected readonly now = inject(Clock).now();

  private readonly route = inject(ActivatedRoute);
  protected readonly id = toSignal(this.route.paramMap.pipe(map(params => params.get('id') ?? '')), {
    initialValue: '',
  });
  protected readonly play = computed(() => this.source()());
  private readonly source = computed(() => {
    const id = this.id();
    return untracked(() => runInInjectionContext(this.injector, () => this.plays.play(id)));
  });

  /** The open night this play was started from. */
  protected readonly night = computed(() => this.nights.open()?.find(n => n.id === this.play()?.nightId) ?? null);

  protected readonly view = signal<View>('auto');
  /** The step on screen. */
  protected readonly step = computed(() => {
    const play = this.play();
    if (!play) return null;
    const view = this.view();
    if (view !== 'auto') return view;
    switch (phase(play)) {
      case 'not_started':
        return 'players';
      case 'ended':
        return 'scores';
      default:
        return 'timer';
    }
  });

  protected readonly phase = computed(() => (this.play() ? phase(this.play()!) : null));
  protected readonly paused = computed(() => (this.play() ? isPaused(this.play()!) : false));
  protected readonly stale = computed(() => (this.play() ? isStale(this.play()!, this.now()) : false));
  protected readonly setupClock = computed(() => clock(this.play() && setupSeconds(this.play()!, this.now())));
  protected readonly gameClock = computed(() => clock(this.play() && gameSeconds(this.play()!, this.now())));
  protected readonly setupTook = computed(() => {
    const seconds = this.play() ? setupSeconds(this.play()!, this.now()) : null;
    return seconds === null ? null : formatMinutes(seconds);
  });
  protected readonly clockLabel = computed(() => {
    const seconds = this.play() ? (this.phase() === 'setup' ? setupSeconds(this.play()!, this.now()) : gameSeconds(this.play()!, this.now())) : null;
    const minutes = Math.floor((seconds ?? 0) / 60);
    const what = this.phase() === 'setup' ? 'Setup' : 'Game';
    return `${what} time, ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}${this.paused() ? ', paused' : ''}`;
  });
  protected readonly names = computed(() => (this.play() ? playerNames(this.play()!) : ''));
  protected readonly result = computed(() => (this.play() ? resultText(this.play()!) : null));

  private readonly ratingSource = computed(() => {
    const bggId = this.play()?.bggId ?? null;
    return untracked(() => (bggId === null ? null : runInInjectionContext(this.injector, () => this.ratings.rating(bggId))));
  });
  /** The rating chosen on the finish screen; undefined until the user touches it. */
  protected readonly chosenRating = signal<number | null | undefined>(undefined);
  protected readonly rating = computed(() => {
    const chosen = this.chosenRating();
    return chosen !== undefined ? chosen : (this.ratingSource()?.() ?? null);
  });

  /** Whether the players of a play under way are being changed, and its clock. */
  protected readonly editingPlayers = signal(false);
  protected readonly adjusting = signal(false);

  protected readonly busy = signal(false);
  protected readonly error = signal('');

  constructor() {
    inject(PageTitle).follow(computed(() => this.play()?.gameName ?? null));

    // Another play opened in the same screen starts from its own timers.
    effect(() => {
      this.id();
      untracked(() => {
        // `?step=scores` comes back from changing the scoresheet.
        this.view.set(this.route.snapshot.queryParamMap.get('step') === 'scores' ? 'scores' : 'auto');
        this.chosenRating.set(undefined);
        this.editingPlayers.set(false);
        this.adjusting.set(false);
      });
    });

    // A play finished elsewhere (or opened by its address) belongs on its own page.
    effect(() => {
      const play = this.play();
      if (play?.status === 'finished' && untracked(this.view) !== 'saved') {
        untracked(() => void this.router.navigate(['/plays', play.id], { replaceUrl: true }));
      }
    });
  }

  protected act(change: (play: Play, now: Date) => Play): Promise<void> {
    return this.run(() => this.plays.update(this.id(), play => change(play, new Date())));
  }

  protected readonly startSetup = () => this.act(startSetup);
  protected readonly startGame = () => this.act(startGame);
  protected readonly pause = () => this.act(pause);
  protected readonly resume = () => this.act(resume);
  protected async finish(): Promise<void> {
    await this.act(finish);
    this.view.set('auto');
  }

  protected scores(): void {
    this.view.set('scores');
  }

  /** From scores to the result: the scores' suggestion is chosen unless a result was already set. */
  protected async toFinish(): Promise<void> {
    await this.run(() =>
      this.plays.update(this.id(), play => {
        const chosen = play.scoring === 'coop' ? play.coopResult !== null : play.players.some(p => p.won);
        return chosen ? play : applyResult(play, suggestWinners(play.players, play.scoring, play.sheet), null);
      }),
    );
    this.view.set('finish');
  }

  protected backFromScores(): void {
    this.view.set('auto');
  }

  protected quickSave(): Promise<void> {
    return this.run(async () => {
      this.view.set('saved');
      try {
        await this.plays.saveQuick(this.id());
      } catch (err) {
        this.view.set('auto');
        throw err;
      }
    });
  }

  protected save(): Promise<void> {
    return this.run(async () => {
      const play = this.play()!;
      const rating = play.bggId !== null && this.chosenRating() !== undefined ? { bggId: play.bggId, value: this.chosenRating()! } : null;
      this.view.set('saved');
      try {
        // A play still running ends when it is saved.
        await this.plays.finish(this.id(), p => (phase(p) === 'game' ? finish(p, new Date()) : p), rating);
      } catch (err) {
        this.view.set('finish');
        throw err;
      }
    });
  }

  protected async discard(): Promise<void> {
    if (!confirm('Discard this play? It will be deleted.')) return;
    await this.run(async () => {
      await this.plays.delete(this.id());
      await this.router.navigate(['/play'], { replaceUrl: true });
    });
  }

  protected async endNight(): Promise<void> {
    const night = this.night();
    if (!night || !confirm('End this game night for everyone? Plays stay in your history.')) return;
    await this.run(async () => {
      await this.nights.end(night);
      await this.router.navigate(['/play'], { replaceUrl: true });
    });
  }

  /** One action at a time; a second tap while saving does nothing. */
  private async run(action: () => Promise<unknown>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      await action();
    } catch {
      this.error.set('That couldn’t be saved. Try again.');
    } finally {
      this.busy.set(false);
    }
  }
}

const clock = (seconds: number | null | undefined) => formatClock(seconds ?? 0);
