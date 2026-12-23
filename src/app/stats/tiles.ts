import { Component, input } from '@angular/core';

import { ui } from '../plays/ui';

export type Tile = { label: string; value: string; note?: string };

/** Single figures, each with what it is based on. */
@Component({
  selector: 'app-tiles',
  template: `
    <dl class="grid grid-cols-2 gap-2.5 nav:grid-cols-[repeat(auto-fit,minmax(160px,1fr))]">
      @for (tile of tiles(); track tile.label) {
        <div [class]="ui.card" class="px-3.5 py-3">
          <dt class="text-[13px]" [class]="ui.muted">{{ tile.label }}</dt>
          <dd>
            <span class="block text-2xl font-semibold">{{ tile.value }}</span>
            @if (tile.note) {
              <span class="block text-[13px]" [class]="ui.muted">{{ tile.note }}</span>
            }
          </dd>
        </div>
      }
    </dl>
  `,
})
export class TilesComponent {
  readonly tiles = input.required<Tile[]>();
  protected readonly ui = ui;
}
