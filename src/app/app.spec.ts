import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { App } from './app';

describe('App', () => {
  beforeEach(async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [provideRouter([])],
    }).compileComponents();
  });

  afterEach(() => localStorage.clear());

  async function render(): Promise<HTMLElement> {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    return fixture.nativeElement;
  }

  it('should create the app', () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    expect(app).toBeTruthy();
  });

  it('should show the theme toggle but no sidebar when logged out', async () => {
    const compiled = await render();
    expect(compiled.querySelector('app-theme-toggle')).not.toBeNull();
    expect(compiled.querySelector('app-sidebar')).toBeNull();
  });

  it('should show the theme toggle and sidebar when logged in', async () => {
    localStorage.setItem('token', 'test-token');
    const compiled = await render();
    expect(compiled.querySelector('app-theme-toggle')).not.toBeNull();
    expect(compiled.querySelector('app-sidebar')).not.toBeNull();
  });
});
