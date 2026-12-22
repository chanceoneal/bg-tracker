import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';

import { AuthService } from '../services/auth.service';
import { LogoutService } from '../sync/logout.service';
import { ThemeToggleComponent } from '../theme-toggle/theme-toggle';
import { PANEL_CLASS, Popover } from './popover';

/** The avatar (with the name beside it in the side menu) and its menu: who, guests, theme, log out. */
@Component({
  selector: 'app-account-menu',
  imports: [RouterLink, ThemeToggleComponent],
  hostDirectives: [Popover],
  host: { class: 'block nav:relative' },
  template: `
    <button
      type="button"
      (click)="popover.toggle()"
      [attr.aria-label]="'Account menu for ' + name()"
      [attr.aria-expanded]="popover.open()"
      class="flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-2.5
             nav:w-full nav:justify-start nav:px-2.5 nav:text-left">
      <span
        class="grid size-8 flex-none place-items-center rounded-full text-[13px] font-bold
               bg-blue-100 text-blue-700 dark:bg-blue-600/20 dark:text-blue-400">{{ initial() }}</span>
      <span class="hidden min-w-0 nav:block">
        <b class="block truncate">{{ name() }}</b>
        <span class="block text-[13px] text-gray-500 dark:text-gray-400">Account</span>
      </span>
    </button>

    @if (popover.open()) {
      <div data-popover [class]="panelClass">
        <div class="mb-1 border-b border-gray-200 px-2.5 py-2 dark:border-gray-700">
          <b class="block wrap-anywhere">{{ name() }}</b>
          @if (auth.user()?.username) {
            <small class="block wrap-anywhere text-gray-500 dark:text-gray-400">{{ auth.user()?.email }}</small>
          }
        </div>
        <a
          routerLink="/guests"
          (click)="popover.close()"
          class="flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2.5 hover:bg-gray-50 dark:hover:bg-gray-700/50">
          <i class="fa-solid fa-address-book w-4 text-center" aria-hidden="true"></i>Guests
        </a>
        <app-theme-toggle variant="menu" (click)="popover.close()" />
        <button
          type="button"
          (click)="logOut()"
          class="flex min-h-11 w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 text-left
                 text-red-700 hover:bg-gray-50 dark:text-red-400 dark:hover:bg-gray-700/50">
          <i class="fa-solid fa-right-from-bracket w-4 text-center" aria-hidden="true"></i>Log out
        </button>
      </div>
    }
  `,
})
export class AccountMenuComponent {
  protected readonly auth = inject(AuthService);
  private readonly logoutService = inject(LogoutService);
  protected readonly popover = inject(Popover);
  protected readonly panelClass = PANEL_CLASS;

  /** Someone who logged in before usernames were stored has only an email. */
  protected readonly name = computed(() => this.auth.user()?.username || this.auth.user()?.email || 'Account');
  protected readonly initial = computed(() => this.name().charAt(0).toUpperCase());

  protected logOut(): void {
    this.popover.close();
    void this.logoutService.logout();
  }
}
