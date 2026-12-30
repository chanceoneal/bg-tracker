import { Component, computed, input } from '@angular/core';

import { Play } from './play.types';
import { formatClock, turnOrder } from './play-times';
import { adminSeconds, hasTurnTimes, playerClock } from './play-turns';
import { ui } from './ui';

/** How long everyone's turns took in a play that is over. Nothing without turn timers. */
@Component({
  selector: 'app-turn-times',
  template: `
    @if (lines(); as lines) {
      <h2 [class]="ui.heading">Turn times</h2>
      <ul [class]="ui.card">
        @for (line of lines; track line.key) {
          <li [class]="ui.row">
            <span class="min-w-0 flex-1 wrap-anywhere">{{ line.name }}</span>
            <span class="flex-none text-right tabular-nums">
              {{ line.time }}
              @if (line.over) { <span class="block text-xs text-red-600 dark:text-red-400">{{ line.over }} over the limit</span> }
            </span>
          </li>
        }
      </ul>
    }
  `,
})
export class TurnTimesComponent {
  readonly play = input.required<Play>();
  protected readonly ui = ui;
  protected readonly lines = computed(() => {
    const [play, now] = [this.play(), new Date()];
    if (!hasTurnTimes(play, now)) return null;
    const lines = turnOrder(play).map(id => {
      const clock = playerClock(play, id, now);
      return { key: id, name: play.players.find(p => p.id === id)!.name, time: formatClock(clock.total), over: clock.over ? formatClock(-clock.shown) : '' };
    });
    const admin = adminSeconds(play, now);
    return admin > 0 ? [...lines, { key: 'admin', name: 'Admin', time: formatClock(admin), over: '' }] : lines;
  });
}
