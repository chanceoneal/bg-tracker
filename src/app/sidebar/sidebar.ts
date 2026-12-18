import { Component, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../services/auth.service';

@Component({
  selector: 'app-sidebar',
  imports: [RouterLink],
  template: `
    <aside
      class="fixed inset-y-0 left-0 z-40 flex flex-col transition-all duration-300
             bg-white dark:bg-gray-800 shadow-md border-r border-gray-200 dark:border-gray-700"
      [class.w-56]="expanded()"
      [class.w-14]="!expanded()">
      <button
        (click)="expanded.set(!expanded())"
        aria-label="Toggle sidebar"
        class="m-2 p-2 rounded-md text-gray-700 dark:text-gray-200
               hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors">
        <i class="fa-solid" [class.fa-bars]="!expanded()" [class.fa-xmark]="expanded()"></i>
      </button>

      <nav class="flex flex-col gap-1 px-2 flex-1">
        <a routerLink="/games"
           class="flex items-center gap-3 p-2 rounded-md text-gray-700 dark:text-gray-200
                  hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors">
          <i class="fa-solid fa-house w-5 text-center"></i>
          @if (expanded()) { <span>Home</span> }
        </a>
      </nav>

      <div class="p-2 border-t border-gray-200 dark:border-gray-700">
        <button
          (click)="authService.logout()"
          class="flex items-center gap-3 w-full p-2 rounded-md text-red-600 dark:text-red-400
                 hover:bg-red-50 dark:hover:bg-red-900/30 transition-colors">
          <i class="fa-solid fa-right-from-bracket w-5 text-center"></i>
          @if (expanded()) { <span>Logout</span> }
        </button>
      </div>
    </aside>
  `
})
export class SidebarComponent {
  protected readonly authService = inject(AuthService);
  protected readonly router = inject(Router);
  protected readonly expanded = signal(false);
}
