import {
  Component,
  ElementRef,
  EnvironmentInjector,
  Injector,
  afterNextRender,
  computed,
  createEnvironmentInjector,
  effect,
  inject,
  runInInjectionContext,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { map } from 'rxjs';

import { PlaceholderGame } from '../game.types';
import { Placeholders } from '../placeholders';
import { LogPlayButtonComponent } from '../../plays/log-play-button';
import { ScoresheetLinkComponent } from '../../plays/scoresheet-link';
import { GameRecordComponent } from '../../stats/game-record';

/** The server rejects longer names, and the change would be lost at sync. */
const MAX_NAME = 100;

/** `/games/p/:id`: a game typed in offline, until it is matched to the real one. */
@Component({
  selector: 'app-placeholder-page',
  imports: [RouterLink, LogPlayButtonComponent, ScoresheetLinkComponent, GameRecordComponent],
  host: { class: 'block' },
  templateUrl: './placeholder-page.html',
})
export class PlaceholderPageComponent {
  private readonly placeholders = inject(Placeholders);
  private readonly router = inject(Router);
  private readonly environment = inject(EnvironmentInjector);
  private readonly injector = inject(Injector);

  /** The router keeps this component when a link leads from one placeholder to another. */
  protected readonly id = toSignal(
    inject(ActivatedRoute).paramMap.pipe(map(params => params.get('id') ?? '')),
    { requireSync: true },
  );
  private readonly source = signal<{ id: string; record: () => PlaceholderGame | null | undefined } | null>(null);
  /** `undefined` while it loads, `null` when there is none. */
  protected readonly placeholder = computed(() => {
    const source = this.source();
    return source?.id === this.id() ? source.record() : undefined;
  });

  protected readonly editing = signal(false);
  protected readonly draft = signal('');
  protected readonly message = signal('');
  protected readonly busy = signal(false);
  /** Set from the moment a delete is under way, so the page never says the placeholder is gone. */
  protected readonly leaving = signal(false);

  private readonly nameBox = viewChild<ElementRef<HTMLInputElement>>('nameBox');
  private readonly renameButton = viewChild<ElementRef<HTMLButtonElement>>('renameButton');

  protected readonly trimmed = computed(() => this.draft().trim());
  protected readonly problem = computed(() => {
    const name = this.trimmed();
    if (name.length === 0) return 'Enter a name.';
    if (name.length > MAX_NAME) return `Use at most ${MAX_NAME} characters.`;
    return '';
  });

  constructor() {
    effect(onCleanup => {
      const id = this.id();
      // Its own injector, so the previous placeholder's query stops when the address changes.
      const injector = createEnvironmentInjector([], this.environment);
      onCleanup(() => injector.destroy());
      untracked(() => {
        this.editing.set(false);
        this.message.set('');
        this.busy.set(false);
        this.leaving.set(false);
        this.source.set({ id, record: runInInjectionContext(injector, () => this.placeholders.get(id)) });
      });
    });

    let redirected: string | null = null;
    effect(() => {
      const matched = this.placeholder()?.matchedBggId;
      if (matched == null) return;
      const target = `${this.id()}:${matched}`;
      untracked(() => {
        if (redirected === target) return;
        redirected = target;
        // Replaces this page: it has nothing more to show once the game is known.
        void this.router.navigate(['/games', matched], { replaceUrl: true });
      });
    });

    // Deleted elsewhere while editing.
    effect(() => {
      if (this.placeholder() === null) untracked(() => this.editing.set(false));
    });
  }

  protected startRename(current: string): void {
    this.draft.set(current);
    this.message.set('');
    this.editing.set(true);
    afterNextRender(() => this.nameBox()?.nativeElement.focus(), { injector: this.injector });
  }

  protected close(): void {
    this.editing.set(false);
    this.message.set('');
    afterNextRender(() => this.renameButton()?.nativeElement.focus(), { injector: this.injector });
  }

  protected onInput(event: Event): void {
    this.draft.set((event.target as HTMLInputElement).value);
    this.message.set('');
  }

  protected async save(current: PlaceholderGame): Promise<void> {
    if (this.busy() || this.problem()) return;
    const name = this.trimmed();
    if (name === current.name) {
      this.close();
      return;
    }
    const id = this.id();
    this.busy.set(true);
    this.message.set('');
    try {
      await this.placeholders.rename(id, name);
    } catch {
      if (this.id() === id) {
        this.busy.set(false);
        this.message.set("The new name couldn't be saved. Try again.");
      }
      return;
    }
    if (this.id() !== id) return;
    this.busy.set(false);
    this.close();
  }

  protected async remove(current: PlaceholderGame): Promise<void> {
    if (this.busy()) return;
    if (!confirm(`Delete "${current.name}"? This can't be undone.`)) return;
    const id = this.id();
    this.busy.set(true);
    this.message.set('');
    this.leaving.set(true);
    try {
      await this.placeholders.remove(id);
    } catch {
      if (this.id() === id) {
        this.busy.set(false);
        this.leaving.set(false);
        this.message.set("The placeholder couldn't be deleted. Try again.");
      }
      return;
    }
    if (this.id() !== id) return;
    // Replaces this page in the history: Back shouldn't lead to a placeholder that is gone.
    let arrived = false;
    try {
      arrived = await this.router.navigate(['/games'], { replaceUrl: true });
    } catch {
      // A page that can't load, for example.
    }
    if (!arrived && this.id() === id) {
      this.busy.set(false);
      this.leaving.set(false);
    }
  }
}
