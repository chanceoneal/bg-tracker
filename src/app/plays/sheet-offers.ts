import { Component, computed, inject, input, output } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { switchMap } from 'rxjs';

import { PlaysService } from './plays.service';
import { SheetContent, rowText, sheetKey } from './scoresheet';
import { FriendSheet, SheetOffersApi } from './sheet-offers.service';
import { ui } from './ui';

/** Friends' scoresheets for a game, to copy: asked from the server, and from plays they shared, which works offline. */
@Component({
  selector: 'app-sheet-offers',
  template: `
    @for (offer of offers(); track offer.friendName) {
      <details class="mt-3" [class]="ui.card">
        <summary class="flex min-h-12 cursor-pointer items-center gap-2 px-3.5 py-2 font-semibold wrap-anywhere">
          <i class="fa-solid fa-table-list text-blue-600 dark:text-blue-400" aria-hidden="true"></i>
          <span class="min-w-0">{{ offer.friendName }} has a scoresheet for this game</span>
        </summary>
        <ul class="border-t border-gray-200 px-3.5 py-2 dark:border-gray-700">
          @for (row of offer.rows; track row.id) {
            <li class="py-1 wrap-anywhere">{{ row.name }} <span class="text-[13px]" [class]="ui.muted">{{ rowText(row, offer.rows) }}</span></li>
          }
        </ul>
        <div class="px-3.5 pb-3">
          <button type="button" [class]="ui.secondary" class="w-full" (click)="use.emit({ scoring: offer.scoring, rows: offer.rows, rounds: offer.rounds })">Use this one</button>
        </div>
      </details>
    }
  `,
})
export class SheetOffersComponent {
  private readonly api = inject(SheetOffersApi);
  private readonly plays = inject(PlaysService);
  readonly bggId = input.required<number>();
  /** The sheet the user already has: the same one isn't offered. */
  readonly current = input<SheetContent | null>(null);
  readonly use = output<SheetContent>();
  protected readonly ui = ui;
  protected readonly rowText = rowText;

  private readonly asked = toSignal(toObservable(this.bggId).pipe(switchMap(bggId => this.api.forGame(bggId))), { initialValue: [] });
  protected readonly offers = computed<FriendSheet[]>(() => {
    // Newest first, so a friend's latest shared play counts.
    const fromPlays = this.plays
      .history()
      .filter(p => p.loggedBy && p.sheet && p.bggId === this.bggId())
      .map(p => ({ friendName: p.loggedBy!, scoring: p.scoring === 'none' ? ('highest' as const) : p.scoring, rows: p.sheet!.rows, rounds: p.sheet!.rounds }));
    const current = this.current();
    const seen = new Set(current ? [sheetKey(current)] : []);
    const people = new Set<string>();
    return [...this.asked(), ...fromPlays].filter(offer => {
      const key = sheetKey(offer);
      if (people.has(offer.friendName) || seen.has(key)) return false;
      people.add(offer.friendName);
      seen.add(key);
      return true;
    });
  });
}
