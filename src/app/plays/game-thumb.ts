import { Component, effect, inject, input, signal } from '@angular/core';

import { DbService } from '../sync/db.service';

/** A game's small picture from its stored copy, or a dice for placeholders and games not loaded yet. */
@Component({
  selector: 'app-game-thumb',
  template: `
    <div class="grid size-11 flex-none place-items-center overflow-hidden rounded-lg bg-gray-100 text-gray-400 dark:bg-gray-700 dark:text-gray-500">
      @if (url(); as src) {
        <img alt="" [src]="src" (error)="url.set(null)" class="size-full object-cover" />
      } @else {
        <i class="fa-solid fa-dice" aria-hidden="true"></i>
      }
    </div>
  `,
})
export class GameThumbComponent {
  private readonly dbs = inject(DbService);
  readonly bggId = input<number | null>(null);
  protected readonly url = signal<string | null>(null);

  constructor() {
    effect(() => {
      const bggId = this.bggId();
      const db = this.dbs.db();
      this.url.set(null);
      if (bggId === null || !db) return;
      void db.games.get(bggId).then(game => {
        if (this.bggId() === bggId) this.url.set(game?.thumbnailUrl ?? null);
      });
    });
  }
}
