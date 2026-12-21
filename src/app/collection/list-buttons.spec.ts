import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';

import { CollectionService } from './collection.service';
import { GameIdentity, ListName } from './collection.types';
import { ListButtonsComponent } from './list-buttons';

const ROOT: GameIdentity = { bggId: 2, name: 'Root', kind: 'base' };

describe('ListButtonsComponent', () => {
  const listsByGame = signal<ReadonlyMap<number, ReadonlySet<ListName>>>(new Map());
  const set = vi.fn();

  beforeEach(() => {
    listsByGame.set(new Map([[2, new Set<ListName>(['owned'])]]));
    set.mockReset().mockResolvedValue({ added: [], removed: [] });
    TestBed.configureTestingModule({
      providers: [{ provide: CollectionService, useValue: { entries: signal([]), listsByGame, set } }],
    });
  });

  async function render(lists?: ListName[]) {
    const fixture = TestBed.createComponent(ListButtonsComponent);
    fixture.componentRef.setInput('game', ROOT);
    if (lists) fixture.componentRef.setInput('lists', lists);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const buttons = () =>
      [...el.querySelectorAll('button')].map(b => [b.getAttribute('aria-label'), b.getAttribute('aria-pressed')]);
    return { fixture, el, buttons };
  }

  it('shows each list and switches it', async () => {
    const { fixture, el, buttons } = await render();
    expect(buttons()).toEqual([['Root: Owned', 'true'], ['Root: Wishlist', 'false'], ['Root: Want to Play', 'false']]);
    el.querySelectorAll('button')[1].click();
    expect(set).toHaveBeenLastCalledWith(ROOT, 'wishlist', true);
    el.querySelectorAll('button')[0].click();
    expect(set).toHaveBeenLastCalledWith(ROOT, 'owned', false);
    listsByGame.set(new Map());
    await fixture.whenStable();
    expect(buttons()[0]).toEqual(['Root: Owned', 'false']);
  });

  it('shows only the lists asked for', async () => {
    expect((await render(['owned'])).buttons()).toEqual([['Root: Owned', 'true']]);
  });

  it('shows an error when saving fails, until the next try', async () => {
    set.mockRejectedValueOnce(new Error('full'));
    const { fixture, el } = await render();
    el.querySelectorAll('button')[0].click();
    await fixture.whenStable();
    expect(el.querySelector('[role="alert"]')!.textContent).toContain("couldn't be saved");
    el.querySelectorAll('button')[0].click();
    await fixture.whenStable();
    expect(el.querySelector('[role="alert"]')).toBeNull();
  });
});
