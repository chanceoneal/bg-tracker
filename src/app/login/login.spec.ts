import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { AuthService } from '../services/auth.service';
import { LogoutService } from '../sync/logout.service';
import { LoginComponent } from './login';

describe('LoginComponent', () => {
  const authenticated = signal(false);
  const deletionFailed = signal(false);

  beforeEach(() => {
    authenticated.set(false);
    deletionFailed.set(false);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        {
          provide: AuthService,
          useValue: { authenticated, authError: signal(null), submitting: signal(false), clearError: () => {} },
        },
        { provide: LogoutService, useValue: { deletionFailed } },
      ],
    });
  });

  async function render() {
    const fixture = TestBed.createComponent(LoginComponent);
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  it('leads back to the games for someone whose login expired', async () => {
    authenticated.set(true);
    const link = (await render()).querySelector('a[href="/games"]');
    expect(link?.textContent?.trim()).toBe('Back to games');
  });

  it('has no way back when logged out, where the games would only lead here again', async () => {
    expect((await render()).querySelector('a[href="/games"]')).toBeNull();
  });

  it("says so when logging out couldn't delete the data on the device", async () => {
    expect((await render()).querySelector('[role=alert]')).toBeNull();
    deletionFailed.set(true);
    expect((await render()).querySelector('[role=alert]')?.textContent).toContain("couldn't be deleted from this device");
  });
});
