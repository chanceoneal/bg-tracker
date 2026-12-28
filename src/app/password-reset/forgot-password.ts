import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';

import { failureText } from '../friends/friends.service';
import { AuthService } from '../services/auth.service';
import { ThemeToggleComponent } from '../theme-toggle/theme-toggle';

/** `/forgot-password`: asks for an email with a link that sets a new password. */
@Component({
  selector: 'app-forgot-password',
  imports: [FormsModule, RouterLink, ThemeToggleComponent],
  templateUrl: './forgot-password.html',
})
export class ForgotPasswordComponent {
  private readonly auth = inject(AuthService);
  protected email = '';
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  /** The address the link was asked for, once it was. */
  protected readonly sentTo = signal<string | null>(null);

  protected async submit(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    const email = this.email;
    try {
      await this.auth.forgotPassword(email);
      this.sentTo.set(email);
    } catch (err) {
      this.error.set(failureText(err));
    } finally {
      this.busy.set(false);
    }
  }
}
