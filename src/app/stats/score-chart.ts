import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';

import { shortDate } from '../plays/play-summary';
import { ui } from '../plays/ui';
import { GameScores } from './stats';
import { number } from './stats-text';

/** The user's score in each play of a game, oldest first, with their average. Each point opens its play. */
@Component({
  selector: 'app-score-chart',
  imports: [RouterLink],
  template: `
    <div [class]="ui.card" class="p-3.5">
      <div class="flex gap-2">
        <div aria-hidden="true" class="relative h-44 flex-none text-right text-[11px] tabular-nums" [class]="ui.muted">
          <!-- Sets the width; the labels themselves are placed at their height. -->
          <span class="invisible block">{{ widest() }}</span>
          @for (tick of ticks(); track tick.top) {
            <span class="absolute right-0 -translate-y-1/2" [style.top.%]="tick.top">{{ tick.text }}</span>
          }
        </div>
        <div class="relative h-44 min-w-0 flex-1">
          @for (tick of ticks(); track tick.top) {
            <span aria-hidden="true" class="absolute inset-x-0 border-t border-gray-200 dark:border-gray-700" [style.top.%]="tick.top"></span>
          }
          <svg aria-hidden="true" class="absolute inset-0 size-full overflow-visible" viewBox="0 0 100 100" preserveAspectRatio="none">
            <line x1="0" x2="100" [attr.y1]="average()" [attr.y2]="average()" vector-effect="non-scaling-stroke" stroke-width="1.5" stroke-dasharray="6 4"
              class="stroke-gray-500 dark:stroke-gray-400" />
            <polyline [attr.points]="path()" fill="none" vector-effect="non-scaling-stroke" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"
              class="stroke-blue-600 dark:stroke-blue-500" />
          </svg>
          <ol>
            @for (point of points(); track point.id) {
              <li>
                <a [routerLink]="['/plays', point.id]" [attr.aria-label]="point.label"
                  class="group absolute grid size-6 -translate-1/2 place-items-center hover:z-10 focus:z-10" [style.left.%]="point.x" [style.top.%]="point.y">
                  <span class="size-2.5 rounded-full bg-blue-600 ring-2 ring-white dark:bg-blue-500 dark:ring-gray-800"></span>
                  <span aria-hidden="true"
                    class="pointer-events-none absolute hidden rounded-lg bg-gray-900 px-2 py-1 text-xs whitespace-nowrap text-white group-hover:block group-focus-visible:block dark:bg-gray-100 dark:text-gray-900"
                    [class]="(point.x > 50 ? 'right-1/2' : 'left-1/2') + (point.y < 25 ? ' top-full' : ' bottom-full')">{{ point.label }}</span>
                </a>
              </li>
            }
          </ol>
        </div>
      </div>
      <p class="mt-3 text-[13px]" [class]="ui.muted">
        Oldest to newest. <span aria-hidden="true" class="inline-block w-5 border-t-[1.5px] border-dashed border-current align-middle"></span>
        Your average, {{ averageText() }}
      </p>
    </div>
  `,
})
export class ScoreChartComponent {
  readonly scores = input.required<GameScores>();
  protected readonly ui = ui;
  private readonly span = computed(() => {
    const { lowest, highest } = this.scores().me!;
    return { lowest, highest, size: highest - lowest };
  });
  protected readonly ticks = computed(() => {
    const { lowest, highest, size } = this.span();
    const middle = (lowest + highest) / 2;
    return (size === 0 ? [highest] : [highest, middle, lowest]).map(value => ({ text: number(value), top: this.top(value) }));
  });
  protected readonly widest = computed(() => this.ticks().map(t => t.text).sort((a, b) => b.length - a.length)[0]);
  protected readonly average = computed(() => this.top(this.scores().me!.average));
  protected readonly averageText = computed(() => number(this.scores().me!.average));
  protected readonly points = computed(() => {
    const { mine } = this.scores();
    return mine.map(({ play, score }, i) => ({
      id: play.id,
      x: 3 + (i / Math.max(1, mine.length - 1)) * 94,
      y: this.top(score),
      label: `${number(score)} on ${shortDate(play.playedOn)}`,
    }));
  });
  protected readonly path = computed(() => this.points().map(p => `${p.x},${p.y}`).join(' '));

  /** Percent from the top, with room above and below for the points. */
  private top(value: number): number {
    const { highest, size } = this.span();
    return size === 0 ? 50 : 6 + ((highest - value) / size) * 88;
  }
}
