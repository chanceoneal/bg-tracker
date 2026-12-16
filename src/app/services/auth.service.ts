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
  // private readonly apiUrl = '/api/auth'; // Assuming the backend is proxied
  private readonly apiUrl = 'http://localhost:3000/api/auth';
  readonly authenticated = signal(this.isAuthenticated());
  readonly loggingIn = signal(false);
  readonly loginError = signal<string | null>(null);

  login(credentials: any): void {
    this.loggingIn.set(true);
    this.loginError.set(null);
    this.http.post<AuthResponse>(`${this.apiUrl}/login`, credentials).subscribe({
      next: res => {
        localStorage.setItem('token', res.token);
        localStorage.setItem('user', JSON.stringify(res.user));
        this.authenticated.set(true);
        this.loggingIn.set(false);
        this.router.navigate(['/home']);
      },
      error: err => {
        this.loginError.set(err.error?.message || err.error?.error || 'Unknown error');
        this.loggingIn.set(false);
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
