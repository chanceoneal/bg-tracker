import { Component, inject, input } from '@angular/core';
import { ThemeService } from '../services/theme-service';
import { NgClass } from '@angular/common';

@Component({
  selector: 'app-theme-toggle',
  template: `
    @if (variant() === 'menu') {
      <button
        type="button"
        (click)="theme.toggle()"
        class="flex min-h-11 w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 text-left
               hover:bg-gray-50 dark:hover:bg-gray-700/50">
        <i class="fa-solid w-4 text-center" [ngClass]="theme.darkMode ? 'fa-sun' : 'fa-moon'" aria-hidden="true"></i>
        {{ theme.darkMode ? 'Light' : 'Dark' }} theme
      </button>
    } @else {
      <button
        type="button"
        (click)="theme.toggle()"
        aria-label="Toggle dark mode"
        class="size-11 rounded-full transition-colors duration-300
               bg-gray-200 dark:bg-gray-700
               hover:bg-gray-300 dark:hover:bg-gray-600">
        <i
          class="fa-solid text-xl text-gray-800 dark:text-gray-100"
          [ngClass]="theme.darkMode ? 'fa-sun' : 'fa-moon'">
        </i>
      </button>
    }
  `,
  imports: [
    NgClass,
  ]
})
export class ThemeToggleComponent {
  theme = inject(ThemeService);
  /** `icon` is a round button on its own; `menu` is a labelled row in the account menu. */
  readonly variant = input<'icon' | 'menu'>('icon');
}
