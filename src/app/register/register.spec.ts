import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { AuthService } from '../services/auth.service';
import { RegisterComponent } from './register';

describe('RegisterComponent', () => {
  const register = vi.fn();

  beforeEach(async () => {
    register.mockReset();
    await TestBed.configureTestingModule({
      imports: [RegisterComponent],
      providers: [provideRouter([]), { provide: AuthService, useValue: fakeAuth(register) }],
    }).compileComponents();
  });

  it('sends email, username and password to the auth service', async () => {
    const fixture = TestBed.createComponent(RegisterComponent);
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement;
    type('#email', 'a@b.co');
    type('#username', 'ann');
    type('#password', 'hunter22');
    await fixture.whenStable();
    el.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
    expect(register).toHaveBeenCalledWith({ email: 'a@b.co', username: 'ann', password: 'hunter22' });

    function type(selector: string, value: string) {
      const input = el.querySelector<HTMLInputElement>(selector)!;
      input.value = value;
      input.dispatchEvent(new Event('input'));
    }
  });

  it('links back to the login screen', async () => {
    const fixture = TestBed.createComponent(RegisterComponent);
    await fixture.whenStable();
    const link = (fixture.nativeElement as HTMLElement).querySelector('a[href="/login"]');
    expect(link).not.toBeNull();
  });
});

function fakeAuth(register: (input: unknown) => void) {
  return { register, authError: signal(null), submitting: signal(false), clearError: () => {} };
}
