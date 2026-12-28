import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import { ForgotPasswordComponent } from './forgot-password';
import { ResetPasswordComponent } from './reset-password';

@Component({ template: '' })
class Blank {}

describe('password reset', () => {
  let http: HttpTestingController;
  let harness: RouterTestingHarness;
  let el: HTMLElement;

  async function open(url: string, component: Type<unknown>) {
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url, component);
    await harness.fixture.whenStable();
    el = harness.routeNativeElement!;
  }

  async function fill(selector: string, value: string) {
    const input = el.querySelector<HTMLInputElement>(selector)!;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    await harness.fixture.whenStable();
  }

  const button = () => el.querySelector<HTMLButtonElement>('button[type=submit]')!;
  const settle = async () => {
    await new Promise(resolve => setTimeout(resolve));
    await harness.fixture.whenStable();
  };

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([
          { path: 'forgot-password', component: ForgotPasswordComponent },
          { path: 'reset-password', component: ResetPasswordComponent },
          { path: 'login', component: Blank },
        ]),
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('asks for a link without saying whether the account exists', async () => {
    await open('/forgot-password', ForgotPasswordComponent);
    expect(button().disabled).toBe(true);
    await fill('#email', 'a@b.co');
    button().click();
    const req = http.expectOne('/api/auth/forgot-password');
    expect(req.request.body).toEqual({ email: 'a@b.co' });
    req.flush({ ok: true });
    await settle();
    expect(el.querySelector('[role=status]')?.textContent).toContain('If a@b.co has an account');
    expect(el.querySelector('form')).toBeNull();
  });

  it('says so when offline and keeps the address', async () => {
    await open('/forgot-password', ForgotPasswordComponent);
    await fill('#email', 'a@b.co');
    button().click();
    http.expectOne('/api/auth/forgot-password').error(new ProgressEvent('error'));
    await settle();
    expect(el.querySelector('[role=alert]')?.textContent).toContain('needs a connection');
    expect(el.querySelector<HTMLInputElement>('#email')!.value).toBe('a@b.co');
  });

  it('sets a new password with the token from the link, then leads to the login', async () => {
    await open('/reset-password#abc-_123', ResetPasswordComponent);
    await fill('#password', '12345');
    expect(button().disabled).toBe(true);
    await fill('#password', 'hunter22');
    button().click();
    const req = http.expectOne('/api/auth/reset-password');
    expect(req.request.body).toEqual({ token: 'abc-_123', password: 'hunter22' });
    req.flush({ ok: true });
    await settle();
    expect(el.querySelector('h1')?.textContent).toBe('Your password is changed');
    expect(el.querySelector('a[href="/login"]')).not.toBeNull();
  });

  it('shows why a link no longer works and offers a new one', async () => {
    await open('/reset-password#old', ResetPasswordComponent);
    await fill('#password', 'hunter22');
    button().click();
    http
      .expectOne('/api/auth/reset-password')
      .flush({ error: 'This link has expired or was already used. Ask for a new one.' }, { status: 400, statusText: 'Bad Request' });
    await settle();
    expect(el.querySelector('[role=alert]')?.textContent).toContain('expired or was already used');
    expect(el.querySelector('a[href="/forgot-password"]')).not.toBeNull();
  });

  it('has no form when the link lost its token', async () => {
    await open('/reset-password', ResetPasswordComponent);
    expect(el.querySelector('h1')?.textContent).toBe('This link is incomplete');
    expect(el.querySelector('form')).toBeNull();
  });
});
