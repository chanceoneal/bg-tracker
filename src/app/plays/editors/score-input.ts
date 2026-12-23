import { Component, ElementRef, computed, input, output, signal, viewChild } from '@angular/core';

import { parseScore } from '../parse-score';
import { ui } from '../ui';

/**
 * A field for one number. While it is being edited a ± button sits inside it, because an iPhone's
 * number pad has no minus key.
 */
@Component({
  selector: 'app-score-input',
  host: { class: 'relative block' },
  template: `
    <input #field type="text" inputmode="decimal" autocomplete="off" enterkeyhint="next" placeholder="—" [class]="ui.input"
      class="block w-full text-right" [class.pl-8]="focused()" [class.px-2]="compact()" [attr.aria-label]="label()"
      [value]="shown()" (focus)="focused.set(true); sent = null" (blur)="commit(); focused.set(false)" (change)="commit()" />
    @if (focused()) {
      <!-- mousedown would take the focus, and with it the keyboard. -->
      <button type="button" tabindex="-1" class="absolute inset-y-0 left-0 w-8 cursor-pointer rounded-l-lg font-bold text-blue-600 dark:text-blue-400"
        [attr.aria-label]="'Change the sign of ' + label()" (mousedown)="$event.preventDefault()" (click)="flip()">±</button>
    }
  `,
})
export class ScoreInputComponent {
  readonly value = input.required<number | null>();
  readonly label = input.required<string>();
  /** Whole numbers only. */
  readonly whole = input(false);
  /** For a table cell. */
  readonly compact = input(false);
  /** Only when it differs from `value`. */
  readonly entered = output<number | null>();
  /** Something that isn't a score was typed; the field shows the old value again. */
  readonly refused = output<void>();
  protected readonly ui = ui;
  protected readonly focused = signal(false);
  protected readonly shown = computed(() => this.value()?.toString() ?? '');
  private readonly field = viewChild.required<ElementRef<HTMLInputElement>>('field');
  /** What was last sent, so leaving the field right after a change doesn't send it twice. */
  protected sent: { from: number | null; to: number | null } | null = null;

  protected flip(): void {
    const field = this.field().nativeElement;
    field.value = /^[-−]/.test(field.value) ? field.value.slice(1) : `-${field.value}`;
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  }

  protected commit(): void {
    const field = this.field().nativeElement;
    const value = parseScore(field.value);
    if (value === 'invalid' || (this.whole() && value !== null && !Number.isInteger(value))) {
      field.value = this.shown();
      this.refused.emit();
      return;
    }
    field.value = value?.toString() ?? '';
    if (value === this.value() || (this.sent?.from === this.value() && this.sent.to === value)) return;
    this.sent = { from: this.value(), to: value };
    this.entered.emit(value);
  }
}
