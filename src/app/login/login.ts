import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AuthService } from '../services/auth.service';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './login.html',
  styleUrl: './login.css'
})
export class LoginComponent {
  private authService = inject(AuthService);

  email = '';
  password = '';
  error = this.authService.loginError;
  loading = this.authService.loggingIn;

  onSubmit() {
    this.authService.login({ email: this.email, password: this.password });
  }
}
