import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import { routes } from '../app.routes';
import { keyboardClosed } from './keyboard-closed';

@Component({ template: '<input>' })
class Form {}

@Component({ template: 'next' })
class Next {}

describe('keyboardClosed', () => {
  let viewport: EventTarget & { height: number; scale: number };
  let mayLeave: boolean;

  beforeEach(() => {
    mayLeave = true;
    viewport = Object.assign(new EventTarget(), { height: 800, scale: 1 });
    vi.stubGlobal('visualViewport', viewport);
    vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(800);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          {
            path: '',
            canActivateChild: [keyboardClosed],
            children: [
              { path: 'form', component: Form, canDeactivate: [() => mayLeave] },
              { path: 'next', component: Next },
            ],
          },
        ]),
      ],
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function typing() {
    const harness = await RouterTestingHarness.create('/form');
    document.body.append(harness.fixture.nativeElement);
    const field = harness.routeNativeElement!.querySelector('input')!;
    field.focus();
    expect(document.activeElement).toBe(field);
    viewport.height = 450;
    return { field, router: TestBed.inject(Router) };
  }

  it('closes the keyboard and waits for it before the next screen opens', async () => {
    const { field, router } = await typing();
    const going = router.navigateByUrl('/next');
    await vi.waitFor(() => expect(document.activeElement).not.toBe(field));
    viewport.height = 600;
    viewport.dispatchEvent(new Event('resize'));
    await new Promise(r => setTimeout(r, 20));
    expect(router.url).toBe('/form');
    viewport.height = 800;
    viewport.dispatchEvent(new Event('resize'));
    expect(await going).toBe(true);
    expect(router.url).toBe('/next');
  });

  it('goes on when the keyboard is never reported closed', async () => {
    const { router } = await typing();
    expect(await router.navigateByUrl('/next')).toBe(true);
  });

  it('keeps the keyboard when the user stays on the screen, or only the query changes', async () => {
    const { field, router } = await typing();
    await router.navigateByUrl('/form?q=a');
    expect(document.activeElement).toBe(field);
    mayLeave = false;
    expect(await router.navigateByUrl('/next')).toBe(false);
    expect(document.activeElement).toBe(field);
  });

  it('guards every screen inside the frame', () => {
    expect(routes.find(route => route.children)!.canActivateChild).toEqual([keyboardClosed]);
  });
});
