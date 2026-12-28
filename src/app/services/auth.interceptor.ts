import { inject } from '@angular/core';
import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { catchError, throwError } from 'rxjs';

import { AuthService } from './auth.service';

const UNAUTHENTICATED_PATHS = [
  '/api/auth/login',
  '/api/auth/register',
  '/api/auth/forgot-password',
  '/api/auth/reset-password',
];

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  if (!req.url.startsWith('/api/')) return next(req);

  // The service worker answers a failed fetch with a made-up 504; past it, a network failure stays status 0.
  const direct = req.clone({ setHeaders: { 'ngsw-bypass': 'true' } });
  if (UNAUTHENTICATED_PATHS.includes(req.url)) return next(direct);

  const auth = inject(AuthService);
  const token = auth.getToken();
  const authorized = token ? direct.clone({ setHeaders: { Authorization: `Bearer ${token}` } }) : direct;
  return next(authorized).pipe(
    catchError((err: unknown) => {
      // Another tab may have logged in since this request left; its token isn't the one that was refused.
      if (err instanceof HttpErrorResponse && err.status === 401 && auth.getToken() === token) auth.markSessionExpired();
      return throwError(() => err);
    }),
  );
};
