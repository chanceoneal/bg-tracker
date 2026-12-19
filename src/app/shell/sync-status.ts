import { Component, computed, effect, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';

import { SyncEngine, SyncState } from '../sync/sync-engine';
import { PANEL_CLASS, Popover } from './popover';

const DOT_CLASS: Record<SyncState, string> = {
  synced: 'bg-emerald-600 dark:bg-emerald-400',
  syncing: 'bg-blue-600 dark:bg-blue-400 animate-pulse motion-reduce:animate-none',
  pending: 'bg-amber-600 dark:bg-amber-400',
  offline: 'bg-gray-500 dark:bg-gray-400',
  'needs-login': 'bg-red-600 dark:bg-red-400',
  error: 'bg-red-600 dark:bg-red-400',
};

/** The sync pill; tapping it shows the last sync time, waiting changes and the last problem. */
@Component({
  selector: 'app-sync-status',
  imports: [RouterLink],
  hostDirectives: [Popover],
  host: { class: 'block nav:relative' },
  template: `
    <button
      type="button"
      (click)="popover.toggle()"
      [attr.aria-label]="'Sync status: ' + label()"
      [attr.aria-expanded]="popover.open()"
      class="flex min-h-11 cursor-pointer items-center nav:w-full">
      <span
        class="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-xs
               border-gray-200 bg-white text-gray-500 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-400
               nav:w-full nav:rounded-[10px] nav:py-2.5">
        <span class="size-[7px] rounded-full" [class]="dotClass()"></span>{{ label() }}
      </span>
    </button>

    @if (popover.open()) {
      <div data-popover [class]="panelClass">
        <div class="mb-1 border-b border-gray-200 px-2.5 py-2 dark:border-gray-700">
          <b class="block">{{ label() }}</b>
          <small class="text-gray-500 dark:text-gray-400">Sync status</small>
        </div>
        <div class="flex justify-between gap-3 px-2.5 py-1.5 text-[13px] text-gray-500 dark:text-gray-400">
          Last synced <b class="font-medium text-gray-900 dark:text-gray-100">{{ lastSynced() }}</b>
        </div>
        <div class="flex justify-between gap-3 px-2.5 py-1.5 text-[13px] text-gray-500 dark:text-gray-400">
          Waiting to send <b class="font-medium text-gray-900 dark:text-gray-100">{{ engine.pending() }}</b>
        </div>
        @if (engine.lastError(); as error) {
          <p class="px-2.5 py-1.5 text-[13px] wrap-anywhere text-red-700 dark:text-red-400">{{ error }}</p>
        }
        @if (engine.rejections().length > 0) {
          <ul class="max-h-60 overflow-y-auto px-2.5 text-[13px] wrap-anywhere text-red-700 dark:text-red-400">
            @for (rejection of engine.rejections(); track rejection.mutationId) {
              <li class="py-1.5">{{ rejection.message }}</li>
            }
          </ul>
        }
        @if (engine.state() === 'needs-login') {
          <a
            routerLink="/login"
            class="flex min-h-11 items-center rounded-lg px-2.5 hover:bg-gray-50 dark:hover:bg-gray-700/50">
            Log in to sync
          </a>
        }
      </div>
    }
  `,
})
export class SyncStatusComponent {
  protected readonly engine = inject(SyncEngine);
  protected readonly popover = inject(Popover);
  protected readonly panelClass = PANEL_CLASS;
  private readonly now = signal(Date.now());

  protected readonly label = computed(() => {
    switch (this.engine.state()) {
      case 'synced':
        return 'Synced';
      case 'syncing':
        return 'Syncing…';
      case 'pending':
        return `${this.engine.pending()} waiting`;
      case 'offline':
        return 'Offline';
      case 'needs-login':
        return 'Log in to sync';
      case 'error':
        return 'Sync problem';
    }
  });
  protected readonly dotClass = computed(() => DOT_CLASS[this.engine.state()]);
  protected readonly lastSynced = computed(() => relativeTime(this.engine.lastSyncAt(), this.now()));

  constructor() {
    // Keeps "2 min ago" true for as long as the details are open.
    effect(onCleanup => {
      if (!this.popover.open()) return;
      this.now.set(Date.now());
      const timer = setInterval(() => this.now.set(Date.now()), 30_000);
      onCleanup(() => clearInterval(timer));
    });

    // Rejected changes count as seen once they were in the open details and the details closed.
    let shown: string[] = [];
    effect(() => {
      if (this.popover.open()) {
        shown = this.engine.rejections().map(rejection => rejection.mutationId);
      } else if (shown.length > 0) {
        void this.engine.dismissRejections(shown);
        shown = [];
      }
    });
  }
}

export function relativeTime(iso: string | null, now: number): string {
  if (iso === null) return 'Never';
  const minutes = Math.floor((now - Date.parse(iso)) / 60_000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours === 1 ? '1 hour ago' : `${hours} hours ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? '1 day ago' : `${days} days ago`;
}
