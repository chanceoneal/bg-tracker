import { Component, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';

import { failureText } from '../friends/friends.service';
import { AuthService } from '../services/auth.service';
import { ThemeToggleComponent } from '../theme-toggle/theme-toggle';

/** `/reset-password#<token>`: where the emailed link leads. Opening it changes nothing. */
@Component({
  selector: 'app-reset-password',
  imports: [FormsModule, RouterLink, ThemeToggleComponent],
  templateUrl: './reset-password.html',
})
export class ResetPasswordComponent {
  private readonly auth = inject(AuthService);
  protected readonly token = toSignal(inject(ActivatedRoute).fragment);
  protected password = '';
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly done = signal(false);

  protected async submit(): Promise<void> {
    const token = this.token();
    if (!token || this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      await this.auth.resetPassword(token, this.password);
      this.done.set(true);
    } catch (err) {
      this.error.set(failureText(err));
    } finally {
      this.busy.set(false);
    }
  }
}
