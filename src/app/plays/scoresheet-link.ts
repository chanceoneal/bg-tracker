import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';

import { GameRef } from '../games/game.types';
import { ScoresheetsService, SheetGame } from './scoresheets.service';
import { ui } from './ui';

/** The game page's way to its scoresheet, or from an expansion to its base game's. */
@Component({
  selector: 'app-scoresheet-link',
  imports: [RouterLink],
  template: `
    @if (base(); as base) {
      <a [routerLink]="['/games', base.bggId, 'scoresheet']" [class]="ui.secondary">
        <i class="fa-solid fa-table-list" aria-hidden="true"></i><span class="min-w-0 wrap-anywhere">Scoresheet of {{ base.name }}</span>
      </a>
    } @else if (sheets.loaded()) {
      <a [routerLink]="link()" [class]="ui.secondary">
        <i class="fa-solid fa-table-list" aria-hidden="true"></i>{{ has() ? 'Scoresheet' : 'Make a scoresheet' }}
      </a>
    }
  `,
})
export class ScoresheetLinkComponent {
  protected readonly sheets = inject(ScoresheetsService);
  readonly game = input.required<SheetGame>();
  /** Set for an expansion. */
  readonly base = input<GameRef | null>(null);
  protected readonly ui = ui;
  protected readonly has = computed(() => this.sheets.find(this.game()) !== null);
  protected readonly link = computed(() => {
    const { bggId, placeholderId } = this.game();
    return bggId !== null ? ['/games', bggId, 'scoresheet'] : ['/games/p', placeholderId, 'scoresheet'];
  });
}
