// src/app/components/theme-toggle/theme-toggle.component.ts
import { Component, inject } from '@angular/core';
import { ThemeService } from '../services/theme-service';
import { NgClass } from '@angular/common';

@Component({
  selector: 'app-theme-toggle',
  template: `
    <button
      (click)="theme.toggle()"
      aria-label="Toggle dark mode"
      class="p-2 rounded-full transition-colors duration-300
             bg-gray-200 dark:bg-gray-700
             hover:bg-gray-300 dark:hover:bg-gray-600">
      <i
        class="fa-solid text-xl text-gray-800 dark:text-gray-100"
        [ngClass]="theme.darkMode ? 'fa-sun' : 'fa-moon'">
      </i>
    </button>
  `,
  imports: [
    NgClass,
  ]
})
export class ThemeToggleComponent {
  theme = inject(ThemeService);
}