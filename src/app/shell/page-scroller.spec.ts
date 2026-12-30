import { TestBed } from '@angular/core/testing';

import { PageScroller } from './page-scroller';

describe('PageScroller', () => {
  let scroller: PageScroller;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [PageScroller] });
    scroller = TestBed.inject(PageScroller);
  });

  afterEach(() => {
    document.querySelector('app-shell')?.remove();
    vi.restoreAllMocks();
  });

  it("reads and sets the position of the frame's main", () => {
    const shell = document.createElement('app-shell');
    const main = document.createElement('main');
    const scrollTo = vi.fn();
    Object.assign(main, { scrollTo });
    shell.append(main);
    document.body.append(shell);
    main.scrollTop = 120;
    expect(scroller.getScrollPosition()).toEqual([0, 120]);
    scroller.scrollToPosition([0, 40], { behavior: 'instant' });
    expect(scrollTo).toHaveBeenCalledWith({ behavior: 'instant', left: 0, top: 40 });
  });

  it('uses the window on a screen without the frame', () => {
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    scroller.scrollToPosition([0, 0]);
    expect(scrollTo).toHaveBeenCalledWith({ left: 0, top: 0 });
  });
});
