import { NgTemplateOutlet } from '@angular/common';
import { Component, Injector, computed, effect, inject, runInInjectionContext, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';

import { NightsService } from '../../nights/nights.service';
import { BackNavigation } from '../../shell/back-navigation';
import { PageTitle } from '../../shell/page-title';
import { Clock } from '../clock';
import { ClockEditorComponent } from '../editors/clock-editor';
import { PhotosEditorComponent } from '../editors/photos-editor';
import { PlayersEditorComponent } from '../editors/players-editor';
import { RatingInputComponent } from '../editors/rating-input';
import { ResultEditorComponent } from '../editors/result-editor';
import { ScoresEditorComponent } from '../editors/scores-editor';
import { TimesEditorComponent } from '../editors/times-editor';
import { TurnTimersComponent } from '../editors/turn-timers';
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
import { endRound, reopenRound, roundNumber, startNextRound } from '../play-turns';
import { PlaysService } from '../plays.service';
import { RatingsService } from '../ratings.service';
import { hasRounds } from '../scoresheet';
import { ScoresheetsService } from '../scoresheets.service';
import { TurnTimesComponent } from '../turn-times';
import { ui } from '../ui';

/**
 * `/play/:id`: players → Start setup → Start game → Finish. Then `/play/:id/scores`, also open during
 * the game and after each round, and `/play/:id/finish`: result, rating, photos → Save.
 * Every step after choosing the game is optional: Save play on the first screen is the quickest log.
 */
@Component({
  selector: 'app-play-flow',
  imports: [
    NgTemplateOutlet,
    RouterLink,
    GameThumbComponent,
    PlayersEditorComponent,
    ClockEditorComponent,
    ScoresEditorComponent,
    ResultEditorComponent,
    TimesEditorComponent,
    TurnTimersComponent,
    TurnTimesComponent,
    PhotosEditorComponent,
    RatingInputComponent,
  ],
  templateUrl: './play-flow.html',
})
export class PlayFlowComponent {
  private readonly plays = inject(PlaysService);
  private readonly ratings = inject(RatingsService);
  private readonly nights = inject(NightsService);
  private readonly sheets = inject(ScoresheetsService);
  private readonly back = inject(BackNavigation);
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

  /** The step in the address; null follows the play's timers. */
  private readonly page = toSignal(this.route.paramMap.pipe(map(params => params.get('step') as 'scores' | 'finish' | null)), {
    initialValue: null,
  });
  private readonly saved = signal(false);
  /** The step on screen. */
  protected readonly step = computed(() => {
    const play = this.play();
    if (!play) return null;
    if (this.saved()) return 'saved';
    const page = this.page();
    if (page) return page;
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
  /** Whether the game's scoresheet is filled in round by round. */
  protected readonly rounds = computed(() => {
    const play = this.play();
    const sheet = play && (play.sheet ?? this.sheets.find(play));
    return !!sheet && hasRounds(sheet);
  });
  protected readonly round = computed(() => (this.play() ? roundNumber(this.play()!) : 1));
  protected readonly roundOver = computed(() => this.phase() === 'game' && !!this.play()!.round?.over);
  /** A game with turn timers may have rounds that no scoresheet knows of. */
  protected readonly canEndRound = computed(() => {
    const play = this.play();
    return this.phase() === 'game' && !this.roundOver() && (this.rounds() || !!play!.turns || !!play!.round);
  });
  /** Whether the scoresheet says how many rounds there are, and this was the last. */
  protected readonly lastRound = computed(() => {
    const play = this.play();
    const planned = play && this.rounds() ? (this.sheets.find(play)?.rounds ?? 1) : 1;
    return planned > 1 && this.round() >= planned;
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
        this.chosenRating.set(undefined);
        this.editingPlayers.set(false);
        this.adjusting.set(false);
      });
    });

    // Going back from "Play saved" leads to the saved play.
    effect(() => {
      this.id();
      this.page();
      untracked(() => this.saved.set(false));
    });

    // Once the game has ended, its scores come next.
    effect(() => {
      if (this.phase() === 'ended' && this.play()!.status === 'in_progress' && !this.page() && !this.saved()) {
        untracked(() => this.open('scores', true));
      }
    });

    // A play finished elsewhere (or opened by its address) belongs on its own page.
    effect(() => {
      const play = this.play();
      if (play?.status === 'finished' && !this.saved()) {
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
  protected readonly finish = () => this.act(finish);
  protected readonly reopenRound = () => this.act(reopenRound);

  /** Ends the round and opens the scoresheet for its points. */
  protected async endRound(): Promise<void> {
    await this.act(endRound);
    if (!this.error() && this.page() !== 'scores') await this.open('scores');
  }

  protected async startNextRound(): Promise<void> {
    await this.act(startNextRound);
    if (!this.error() && this.page() === 'scores') this.leaveScores();
  }

  protected scores(replaceUrl = false): Promise<void> {
    return this.open('scores', replaceUrl);
  }

  /** To the timer, or the players before it: the page the scores were opened from. */
  protected leaveScores(): void {
    this.back.back(`/play/${this.id()}`);
  }

  private async open(step: 'scores' | 'finish', replaceUrl = false): Promise<void> {
    await this.router.navigate(['/play', this.id(), step], { replaceUrl });
  }

  /** Ends the game from the scoresheet. */
  protected finishGame(): Promise<void> {
    return this.toFinish(play => finish(play, new Date()));
  }

  /** From scores to the result: the scores' suggestion is chosen unless a result was already set. */
  protected async toFinish(end: (play: Play) => Play = play => play): Promise<void> {
    await this.run(() =>
      this.plays.update(this.id(), stored => {
        const play = end(stored);
        const chosen = play.scoring === 'coop' ? play.coopResult !== null : play.players.some(p => p.won);
        return chosen ? play : applyResult(play, suggestWinners(play.players, play.scoring, play.sheet), null);
      }),
    );
    if (!this.error()) await this.open('finish', true);
  }

  protected quickSave(): Promise<void> {
    return this.run(async () => {
      this.saved.set(true);
      try {
        await this.plays.saveQuick(this.id());
      } catch (err) {
        this.saved.set(false);
        throw err;
      }
    });
  }

  protected save(): Promise<void> {
    return this.run(async () => {
      const play = this.play()!;
      const rating = play.bggId !== null && this.chosenRating() !== undefined ? { bggId: play.bggId, value: this.chosenRating()! } : null;
      this.saved.set(true);
      try {
        // A play still running ends when it is saved.
        await this.plays.finish(this.id(), p => (phase(p) === 'game' ? finish(p, new Date()) : p), rating);
      } catch (err) {
        this.saved.set(false);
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
