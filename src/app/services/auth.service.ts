import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';

export interface User {
  id: string;
  email: string;
}

export interface AuthResponse {
  user: User;
  token: string;
}

@Injectable({
  providedIn: 'root'
})
export class AuthService {
  private http = inject(HttpClient);
  private router = inject(Router);
  private readonly apiUrl = '/api/auth';
  readonly authenticated = signal(this.isAuthenticated());
  readonly submitting = signal(false);
  readonly authError = signal<string | null>(null);

  login(credentials: { email: string; password: string }): void {
    this.authenticate('login', credentials);
  }

  register(details: { email: string; username: string; password: string }): void {
    this.authenticate('register', details);
  }

  clearError(): void {
    this.authError.set(null);
  }

  private authenticate(path: 'login' | 'register', body: object): void {
    this.submitting.set(true);
    this.authError.set(null);
    this.http.post<AuthResponse>(`${this.apiUrl}/${path}`, body).subscribe({
      next: res => {
        localStorage.setItem('token', res.token);
        localStorage.setItem('user', JSON.stringify(res.user));
        this.authenticated.set(true);
        this.submitting.set(false);
        this.router.navigate(['/home']);
      },
      error: err => {
        this.authError.set(err.error?.error || err.error?.message || 'Something went wrong, try again');
        this.submitting.set(false);
      }
    });
  }

  logout(): void {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    this.authenticated.set(false);
    this.router.navigate(['/login']);
  }

  getToken(): string | null {
    return localStorage.getItem('token');
  }

  getUser(): User | null {
    const user = localStorage.getItem('user');
    return user ? JSON.parse(user) : null;
  }

  isAuthenticated(): boolean {
    return !!this.getToken();
  }
}
