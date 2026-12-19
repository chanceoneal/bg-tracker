import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AuthService } from '../services/auth.service';
import { LogoutService } from '../sync/logout.service';
import { ThemeToggleComponent } from '../theme-toggle/theme-toggle';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, ThemeToggleComponent],
  templateUrl: './login.html',
  styleUrl: './login.css'
})
export class LoginComponent {
  private authService = inject(AuthService);

  /** True with an expired login too: the app stays usable, so there is a way back to it. */
  authenticated = this.authService.authenticated;
  deletionFailed = inject(LogoutService).deletionFailed;

  email = '';
  password = '';
  error = this.authService.authError;
  loading = this.authService.submitting;

  constructor() {
    this.authService.clearError();
  }

  onSubmit() {
    this.authService.login({ email: this.email, password: this.password });
  }
}
