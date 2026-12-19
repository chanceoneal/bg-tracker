import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AuthService } from '../services/auth.service';
import { ThemeToggleComponent } from '../theme-toggle/theme-toggle';

@Component({
  selector: 'app-register',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, ThemeToggleComponent],
  templateUrl: './register.html',
})
export class RegisterComponent {
  private authService = inject(AuthService);

  email = '';
  username = '';
  password = '';
  error = this.authService.authError;
  loading = this.authService.submitting;

  constructor() {
    this.authService.clearError();
  }

  onSubmit() {
    this.authService.register({ email: this.email, username: this.username, password: this.password });
  }
}
