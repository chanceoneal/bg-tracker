import { ApplicationRef, Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';

import { AuthService } from './auth.service';

@Component({ template: '' })
class Blank {}

describe('AuthService', () => {
  let service: AuthService;
  let httpTesting: HttpTestingController;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([{ path: 'home', component: Blank }])],
    });
    service = TestBed.inject(AuthService);
    httpTesting = TestBed.inject(HttpTestingController);
  });

  afterEach(() => httpTesting.verify());

  it('logs in against the same-origin API', () => {
    service.login({ email: 'a@b.co', password: 'hunter22' });
    const req = httpTesting.expectOne('/api/auth/login');
    expect(req.request.method).toBe('POST');
    req.flush({ token: 't', user: { id: 'u1', email: 'a@b.co' } });
    expect(localStorage.getItem('token')).toBe('t');
  });

  it('registers, stores the token and goes home', async () => {
    const router = TestBed.inject(Router);
    service.register({ email: 'a@b.co', username: 'ann', password: 'hunter22' });
    const req = httpTesting.expectOne('/api/auth/register');
    expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ email: 'a@b.co', username: 'ann', password: 'hunter22' });
    req.flush({ token: 't2', user: { id: 'u2', email: 'a@b.co' } });
    await TestBed.inject(ApplicationRef).whenStable();
    expect(localStorage.getItem('token')).toBe('t2');
    expect(service.authenticated()).toBe(true);
    expect(router.url).toBe('/home');
  });

  it('shows the server error when registering fails', () => {
    service.register({ email: 'a@b.co', username: 'ann', password: 'hunter22' });
    httpTesting
      .expectOne('/api/auth/register')
      .flush({ error: 'Email already registered' }, { status: 409, statusText: 'Conflict' });
    expect(service.authError()).toBe('Email already registered');
    expect(service.submitting()).toBe(false);
    expect(localStorage.getItem('token')).toBeNull();
  });
});
