import { Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';

import { ui } from '../../plays/ui';
import { AuthService } from '../../services/auth.service';
import { rememberInvite } from '../../services/return-to';
import { FriendsService, failureText } from '../friends.service';

/** `/invite/:token`: who the invite is from, and a button. Opening it changes nothing. */
@Component({
  selector: 'app-invite-page',
  imports: [RouterLink],
  template: `
    <main class="flex min-h-dvh items-center justify-center bg-gray-100 px-4 text-gray-900 dark:bg-gray-900 dark:text-gray-100">
      <div class="w-full max-w-md p-8 text-center" [class]="ui.card">
        <i class="fa-solid fa-dice text-4xl text-blue-600 dark:text-blue-400" aria-hidden="true"></i>
        @if (from(); as name) {
          <h1 class="mt-4 text-2xl font-bold wrap-anywhere">Be friends with {{ name }}?</h1>
          <p class="mt-2 text-[15px]" [class]="ui.muted">You’ll see each other’s collections, and the plays you log together reach you both.</p>
          @if (canAccept()) {
            <button type="button" [class]="ui.primary" class="mt-6" [disabled]="busy()" (click)="accept()">Be friends</button>
            <a routerLink="/play" [class]="ui.quiet" class="mt-1">Not now</a>
          } @else {
            <a routerLink="/register" (click)="remember()" [class]="ui.primary" class="mt-6">Create an account</a>
            <a routerLink="/login" (click)="remember()" [class]="ui.quiet" class="mt-1">I have an account</a>
          }
        } @else if (!error()) {
          <p class="mt-4" [class]="ui.muted" role="status">Opening the invite…</p>
        }
        @if (error()) {
          <p class="mt-4 text-[15px] text-red-600 dark:text-red-400" role="alert">{{ error() }}</p>
          <a routerLink="/play" [class]="ui.quiet" class="mt-2">Open BgTracker</a>
        }
      </div>
    </main>
  `,
})
export class InvitePageComponent {
  private readonly auth = inject(AuthService);
  private readonly friends = inject(FriendsService);
  private readonly router = inject(Router);
  private readonly token = inject(ActivatedRoute).snapshot.paramMap.get('token') ?? '';
  protected readonly ui = ui;
  protected readonly from = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly canAccept = computed(() => this.auth.authenticated() && !this.auth.sessionExpired());

  constructor() {
    this.friends.inviter(this.token).then(
      name => this.from.set(name),
      err => this.error.set(failureText(err)),
    );
  }

  protected remember(): void {
    rememberInvite(this.token);
  }

  protected async accept(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      await this.friends.acceptInvite(this.token);
      await this.router.navigate(['/friends'], { replaceUrl: true });
    } catch (err) {
      this.error.set(failureText(err));
    } finally {
      this.busy.set(false);
    }
  }
}
