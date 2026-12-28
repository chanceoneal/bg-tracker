import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';

import { takeReturnTo } from './return-to';

export interface User {
  id: string;
  email: string;
  username: string;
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
  /** A token is stored, even an expired one, so the app stays usable offline. */
  readonly authenticated = signal(this.getToken() !== null);
  /** The token's `exp` has passed, or the API answered 401. */
  readonly sessionExpired = signal(this.tokenExpired());
  readonly user = signal<User | null>(this.readUser());
  readonly submitting = signal(false);
  readonly authError = signal<string | null>(null);

  constructor() {
    // Other tabs share localStorage but not this tab's signals; follow their login and logout.
    const onStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== 'token' && event.key !== 'user') return;
      this.user.set(this.readUser());
      this.authenticated.set(this.getToken() !== null);
      this.sessionExpired.set(this.tokenExpired());
      if (this.getToken() === null) this.router.navigate(['/login']);
    };
    window.addEventListener('storage', onStorage);
    inject(DestroyRef).onDestroy(() => window.removeEventListener('storage', onStorage));
  }

  login(credentials: { email: string; password: string }): void {
    this.authenticate('login', credentials);
  }

  register(details: { email: string; username: string; password: string }): void {
    this.authenticate('register', details);
  }

  /** Asks for a reset email. Succeeds for an address without an account too. */
  async forgotPassword(email: string): Promise<void> {
    await firstValueFrom(this.http.post(`${this.apiUrl}/forgot-password`, { email }));
  }

  /** Sets a new password with the token from the email. The server then refuses every earlier login. */
  async resetPassword(token: string, password: string): Promise<void> {
    await firstValueFrom(this.http.post(`${this.apiUrl}/reset-password`, { token, password }));
  }

  refreshExpiry(): void {
    this.sessionExpired.set(this.tokenExpired());
  }

  markSessionExpired(): void {
    this.sessionExpired.set(true);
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
        this.user.set(res.user);
        this.authenticated.set(true);
        this.sessionExpired.set(false);
        this.submitting.set(false);
        const returnTo = takeReturnTo();
        if (returnTo) this.router.navigateByUrl(returnTo);
        else this.router.navigate(['/play']);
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
    this.sessionExpired.set(false);
    this.user.set(null);
    this.router.navigate(['/login']);
  }

  getToken(): string | null {
    return localStorage.getItem('token');
  }

  /** The `userId` claim of the token stored right now (another tab may have replaced it), or null. */
  tokenUserId(): string | null {
    const userId = this.tokenPayload()?.['userId'];
    return typeof userId === 'string' ? userId : null;
  }

  private tokenPayload(): Record<string, unknown> | null {
    const token = this.getToken();
    if (token === null) return null;
    try {
      const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      const parsed = JSON.parse(atob(payload));
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }

  private readUser(): User | null {
    try {
      const user = localStorage.getItem('user');
      return user ? JSON.parse(user) : null;
    } catch {
      return null;
    }
  }

  /** No token means nothing to expire; an unreadable token counts as expired. */
  private tokenExpired(): boolean {
    if (this.getToken() === null) return false;
    const exp = this.tokenPayload()?.['exp'];
    return typeof exp !== 'number' || exp * 1000 <= Date.now();
  }
}
