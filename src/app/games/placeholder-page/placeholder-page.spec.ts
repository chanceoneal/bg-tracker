import { Location } from '@angular/common';
import { Component, WritableSignal, inject, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, TitleStrategy, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';

import { PageTitle } from '../../shell/page-title';
import { PlaceholderGame } from '../game.types';
import { Placeholders } from '../placeholders';
import { PlaceholderPageComponent } from './placeholder-page';

@Component({ template: '' })
class Blank {}

/** Stands in for the search screen: choosing a game matches the placeholder, then opens it like the real one. */
@Component({ template: '<button (click)="choose()">Choose</button>' })
class FakeSearch {
  private readonly router = inject(Router);
  choose() {
    matchInStore();
    void this.router.navigate(['/games', 7], { replaceUrl: true });
  }
}
let matchInStore: () => void;

function make(id: string, name: string, matchedBggId: number | null = null): PlaceholderGame {
  return { id, name, matchedBggId, updatedAt: '2026-12-18T00:00:00Z' };
}

describe('PlaceholderPageComponent', () => {
  let records: Map<string, WritableSignal<PlaceholderGame | null | undefined>>;
  const rename = vi.fn();
  const remove = vi.fn();
  const record = (id: string) => {
    if (!records.has(id)) records.set(id, signal<PlaceholderGame | null | undefined>(undefined));
    return records.get(id)!;
  };

  beforeEach(() => {
    records = new Map();
    matchInStore = () => record('p1').set(make('p1', 'Ticket to', 7));
    rename.mockReset().mockResolvedValue(undefined);
    remove.mockReset().mockResolvedValue(undefined);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'games', component: FakeSearch },
          {
            path: 'games/p/:id',
            component: PlaceholderPageComponent,
            title: 'Placeholder',
            data: { back: '/games' },
          },
          { path: 'games/:bggId', component: Blank },
        ]),
        { provide: TitleStrategy, useExisting: PageTitle },
        { provide: Placeholders, useValue: { get: (id: string) => record(id), rename, remove } },
      ],
    });
  });

  afterEach(() => vi.restoreAllMocks());

  async function render(id = 'p1', initial: PlaceholderGame | null | 'loading' = make('p1', 'Ticket to')) {
    if (initial !== 'loading') record(id).set(initial);
    const harness = await RouterTestingHarness.create(`/games/p/${id}`);
    const router = TestBed.inject(Router);
    router.setUpLocationChangeListener();
    const el = harness.fixture.nativeElement as HTMLElement;
    const settle = async () => {
      await harness.fixture.whenStable();
      harness.detectChanges();
      await harness.fixture.whenStable();
    };
    await settle();
    const set = async (key: string, value: PlaceholderGame | null | undefined) => {
      record(key).set(value);
      await settle();
    };
    const button = (text: string) =>
      [...el.querySelectorAll('button')].find(b => b.textContent!.trim() === text) as HTMLButtonElement | undefined;
    const link = (text: string) =>
      [...el.querySelectorAll('a')].find(a => a.textContent!.includes(text)) as HTMLAnchorElement | undefined;
    const box = () => el.querySelector<HTMLInputElement>('input');
    const type = async (text: string) => {
      box()!.value = text;
      box()!.dispatchEvent(new Event('input'));
      await settle();
    };
    const press = async (key: string) => {
      box()!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      await settle();
    };
    const go = async (url: string) => {
      await router.navigateByUrl(url);
      await settle();
    };
    return { el, settle, set, button, link, box, type, press, go, router, url: () => router.url, harness };
  }

  it('shows the name with a Placeholder badge', async () => {
    const { el } = await render();
    expect(el.querySelector('h1')!.textContent).toContain('Ticket to');
    expect(el.textContent).toContain('Placeholder');
    expect(el.textContent).toContain("Added offline. Match it to the real game when you're back online.");
    expect(TestBed.inject(PageTitle).title()).toBe('Placeholder');
  });

  it('shows a spinner while the placeholder loads', async () => {
    const { el, set } = await render('p1', 'loading');
    expect(el.querySelector('.fa-spinner')).not.toBeNull();
    expect(el.textContent).not.toContain('no longer exists');
    await set('p1', make('p1', 'Ticket to'));
    expect(el.querySelector('.fa-spinner')).toBeNull();
  });

  it('says so when the placeholder is gone, with a way back', async () => {
    const { el, link } = await render('p1', null);
    expect(el.textContent).toContain('This placeholder no longer exists');
    expect(link('Back to games')!.getAttribute('href')).toBe('/games');
  });

  describe('rename', () => {
    it('opens a labelled input with the current name, focused', async () => {
      const { el, button, box, settle } = await render();
      button('Rename')!.click();
      await settle();
      expect(box()!.value).toBe('Ticket to');
      expect(el.querySelector(`label[for="${box()!.id}"]`)!.textContent).toContain('Name');
      expect(document.activeElement).toBe(box());
      expect(button('Save')).toBeDefined();
      expect(button('Cancel')).toBeDefined();
    });

    it('saves the trimmed name on Save and on Enter, then returns focus to Rename', async () => {
      const { el, button, box, type, press, settle } = await render();
      button('Rename')!.click();
      await settle();
      await type('  Ticket to Ride  ');
      button('Save')!.click();
      await settle();
      expect(rename.mock.calls).toEqual([['p1', 'Ticket to Ride']]);
      expect(box()).toBeNull();
      expect(document.activeElement).toBe(button('Rename'));

      button('Rename')!.click();
      await settle();
      await type('Ticket to Ride: Europe');
      await press('Enter');
      expect(rename.mock.calls[1]).toEqual(['p1', 'Ticket to Ride: Europe']);
      expect(el.querySelector('input')).toBeNull();
    });

    it('cancels on Cancel and on Escape without saving', async () => {
      const { button, box, type, press, settle } = await render();
      button('Rename')!.click();
      await settle();
      await type('Other');
      button('Cancel')!.click();
      await settle();
      expect(box()).toBeNull();
      expect(document.activeElement).toBe(button('Rename'));

      button('Rename')!.click();
      await settle();
      expect(box()!.value).toBe('Ticket to');
      await type('Other');
      await press('Escape');
      expect(box()).toBeNull();
      expect(document.activeElement).toBe(button('Rename'));
      expect(rename).not.toHaveBeenCalled();
    });

    it('closes without saving when the name is unchanged', async () => {
      const { button, box, type, settle } = await render();
      button('Rename')!.click();
      await settle();
      await type('  Ticket to ');
      button('Save')!.click();
      await settle();
      expect(rename).not.toHaveBeenCalled();
      expect(box()).toBeNull();
    });

    it('cannot save an empty name or one over 100 characters, and says why', async () => {
      const { el, button, box, type, press, settle } = await render();
      button('Rename')!.click();
      await settle();
      await type('   ');
      expect(el.querySelector('[role="alert"]')!.textContent).toContain('Enter a name.');
      expect(button('Save')!.disabled).toBe(true);
      await press('Enter');
      await type('x'.repeat(101));
      expect(el.querySelector('[role="alert"]')!.textContent).toContain('100 characters');
      expect(button('Save')!.disabled).toBe(true);
      await press('Enter');
      expect(rename).not.toHaveBeenCalled();
      expect(box()).not.toBeNull();
      await type('x'.repeat(100));
      expect(el.querySelector('[role="alert"]')).toBeNull();
      expect(button('Save')!.disabled).toBe(false);
    });

    it('keeps the input and says so when saving fails, and tries again on request', async () => {
      rename.mockRejectedValueOnce(new Error('quota'));
      const { el, button, box, type, settle } = await render();
      button('Rename')!.click();
      await settle();
      await type('Ticket to Ride');
      button('Save')!.click();
      await settle();
      expect(box()!.value).toBe('Ticket to Ride');
      expect(el.querySelector('[role="alert"]')!.textContent).toContain("couldn't be saved");
      button('Save')!.click();
      await settle();
      expect(rename).toHaveBeenCalledTimes(2);
      expect(box()).toBeNull();
    });

    it('does not overwrite what is being typed when sync brings an update', async () => {
      const { el, button, box, type, set, settle } = await render();
      button('Rename')!.click();
      await settle();
      await type('My own edit');
      await set('p1', make('p1', 'Changed elsewhere'));
      expect(box()!.value).toBe('My own edit');
      expect(el.querySelector('h1')!.textContent).toContain('Changed elsewhere');
    });

    it('ignores a second tap on Save while the first is being saved', async () => {
      let finish!: () => void;
      rename.mockReturnValueOnce(new Promise<void>(resolve => (finish = resolve)));
      const { button, type, settle } = await render();
      button('Rename')!.click();
      await settle();
      await type('Ticket to Ride');
      button('Save')!.click();
      button('Save')!.click();
      finish();
      await settle();
      expect(rename).toHaveBeenCalledTimes(1);
    });
  });

  describe('delete', () => {
    it('asks first, and does nothing when the user declines', async () => {
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
      const { button, settle, url } = await render();
      button('Delete')!.click();
      await settle();
      expect(confirm).toHaveBeenCalledWith('Delete "Ticket to"? This can\'t be undone.');
      expect(remove).not.toHaveBeenCalled();
      expect(url()).toBe('/games/p/p1');
    });

    it('deletes, then goes to /games replacing the page, without the missing message', async () => {
      vi.spyOn(window, 'confirm').mockReturnValue(true);
      const { el, button, settle, router, url, harness } = await render();
      const navigate = vi.spyOn(router, 'navigate');
      const seen: string[] = [];
      remove.mockImplementation(async () => {
        // The live query reports the deletion before the call returns.
        record('p1').set(null);
        harness.detectChanges();
        await harness.fixture.whenStable();
        seen.push(el.textContent!);
      });
      button('Delete')!.click();
      await settle();
      await vi.waitFor(() => expect(url()).toBe('/games'));
      expect(remove.mock.calls).toEqual([['p1']]);
      expect(navigate).toHaveBeenCalledWith(['/games'], { replaceUrl: true });
      expect(url()).toBe('/games');
      expect(seen.join()).not.toContain('no longer exists');
      expect(el.textContent).not.toContain('no longer exists');
    });

    it('shows the missing page, not a blank, when the navigation away does not happen', async () => {
      vi.spyOn(window, 'confirm').mockReturnValue(true);
      const { el, button, settle, router, link } = await render();
      remove.mockImplementation(async () => record('p1').set(null));
      const navigate = vi.spyOn(router, 'navigate');
      navigate.mockResolvedValueOnce(false);
      button('Delete')!.click();
      await settle();
      expect(el.textContent).toContain('This placeholder no longer exists');
      expect(link('Back to games')).toBeDefined();

    });

    it('also recovers when the navigation away throws', async () => {
      vi.spyOn(window, 'confirm').mockReturnValue(true);
      const { el, button, settle, router } = await render();
      remove.mockImplementation(async () => record('p1').set(null));
      vi.spyOn(router, 'navigate').mockRejectedValueOnce(new Error('chunk'));
      button('Delete')!.click();
      await settle();
      expect(el.textContent).toContain('This placeholder no longer exists');
    });

    it('says so and stays when deleting fails', async () => {
      vi.spyOn(window, 'confirm').mockReturnValue(true);
      remove.mockRejectedValueOnce(new Error('quota'));
      const { el, button, settle, url } = await render();
      button('Delete')!.click();
      await settle();
      expect(el.querySelector('[role="alert"]')!.textContent).toContain("couldn't be deleted");
      expect(url()).toBe('/games/p/p1');
      expect(el.querySelector('h1')!.textContent).toContain('Ticket to');
    });
  });

  describe('Find on BoardGameGeek', () => {
    it('opens search with the name and the match', async () => {
      const { link, router } = await render();
      const a = link('Find on BoardGameGeek')!;
      expect(a.getAttribute('href')).toBe('/games?q=Ticket%20to&match=p1');
      a.click();
      await TestBed.inject(Router).navigated;
      await new Promise(resolve => setTimeout(resolve));
      expect(router.url).toBe('/games?q=Ticket%20to&match=p1');
    });

    it('carries names with &, #, ? and quotes intact', async () => {
      const name = 'Q&A #1? "Best" of';
      const { link, router } = await render('p1', make('p1', name));
      link('Find on BoardGameGeek')!.click();
      await new Promise(resolve => setTimeout(resolve));
      const tree = router.parseUrl(router.url);
      expect(tree.queryParams).toEqual({ q: name, match: 'p1' });
    });
  });

  describe('once matched', () => {
    it('opens the real game, replacing this page', async () => {
      const { router, url, settle } = await render('p1', make('p1', 'Ticket to', 7));
      await settle();
      expect(url()).toBe('/games/7');
      expect(router.url).not.toContain('/p/');
    });

    it('does the same when the match arrives by sync while the page is open', async () => {
      const { el, set, button, settle, url } = await render();
      button('Rename')!.click();
      await settle();
      await set('p1', make('p1', 'Ticket to', 12));
      expect(url()).toBe('/games/12');
      expect(el.querySelector('input')).toBeNull();
    });

    it('does not let Back loop between the placeholder and its game', async () => {
      const { el, go, settle, link, url } = await render();
      await go('/games');
      await go('/games/p/p1');
      // Find on BoardGameGeek, then choose a game on the search screen.
      link('Find on BoardGameGeek')!.click();
      await settle();
      await new Promise(resolve => setTimeout(resolve, 20));
      await settle();
      expect(url()).toBe('/games?q=Ticket%20to&match=p1');
      el.querySelector('button')!.click();
      await new Promise(resolve => setTimeout(resolve, 20));
      await settle();
      expect(url()).toBe('/games/7');

      const location = TestBed.inject(Location);
      const visited: string[] = [];
      for (let i = 0; i < 2; i++) {
        location.back();
        await new Promise(resolve => setTimeout(resolve, 30));
        await settle();
        visited.push(url());
      }
      // The first Back reaches the placeholder, which hands on to the game again, replacing itself,
      // so it seems to do nothing; the second Back already leaves for the page before.
      expect(visited).toEqual(['/games/7', '/games']);
    });
  });

  describe('when the router reuses the component for another placeholder', () => {
    it('follows the new id and closes an open edit', async () => {
      const { el, button, box, set, go, settle } = await render();
      await set('p2', make('p2', 'Azul'));
      button('Rename')!.click();
      await settle();
      await go('/games/p/p2');
      expect(box()).toBeNull();
      expect(el.querySelector('h1')!.textContent).toContain('Azul');
      button('Rename')!.click();
      await settle();
      expect(box()!.value).toBe('Azul');
    });

    it('shows nothing of the old one while the new one loads', async () => {
      const { el, go } = await render();
      await go('/games/p/p2');
      expect(el.textContent).not.toContain('Ticket to');
      expect(el.querySelector('.fa-spinner')).not.toBeNull();
    });
  });

  it('makes every control at least 44px tall', async () => {
    const { el, button, settle } = await render();
    button('Rename')!.click();
    await settle();
    for (const control of el.querySelectorAll('button, a, input')) {
      expect(control.className, control.outerHTML).toMatch(/min-h-1[1-9]|min-h-12/);
    }
  });
});
