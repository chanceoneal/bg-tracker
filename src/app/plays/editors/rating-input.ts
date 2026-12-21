import { Component, input, output } from '@angular/core';

/** 1 to 10; tapping the chosen number again clears it. */
@Component({
  selector: 'app-rating-input',
  template: `
    <div class="grid grid-cols-10 gap-1" role="group" [attr.aria-label]="label()">
      @for (n of numbers; track n) {
        <button type="button" [attr.aria-pressed]="value() === n" [attr.aria-label]="n + ' out of 10'"
          class="min-h-11 cursor-pointer rounded-lg border font-bold"
          [class]="value() === n ? 'border-blue-600 bg-blue-600 text-white' : 'border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800'"
          (click)="changed.emit(value() === n ? null : n)">{{ n }}</button>
      }
    </div>
  `,
})
export class RatingInputComponent {
  readonly value = input<number | null>(null);
  readonly label = input('Rating');
  readonly changed = output<number | null>();
  protected readonly numbers = Array.from({ length: 10 }, (_, i) => i + 1);
}
