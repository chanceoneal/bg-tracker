import { DestroyRef, Signal, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';

import { Filters, NO_FILTERS, PAGE, fromParams, toParams } from './filters';

export type FilterState = {
  filters: Signal<Filters>;
  /** Changes some filters and the address with them. History starts again at its first page. */
  set(change: Partial<Filters>): void;
  clear(): void;
};

/**
 * The filters in this page's address, so Back and switching between Stats and History keep them.
 * Call in the page's injection context.
 */
export function injectFilters(): FilterState {
  const route = inject(ActivatedRoute);
  const router = inject(Router);
  const filters = signal<Filters>(NO_FILTERS);
  // While typing, the address trails behind; reading it back then would undo the last letters.
  let writing = 0;
  const reading = route.queryParamMap.subscribe(params => {
    if (writing === 0) filters.set(fromParams(name => params.get(name)));
  });
  inject(DestroyRef).onDestroy(() => reading.unsubscribe());

  const write = (next: Filters) => {
    filters.set(next);
    writing++;
    void router
      .navigate([], { relativeTo: route, queryParams: toParams(next), replaceUrl: true, scroll: 'manual' })
      .finally(() => writing--);
  };
  return {
    filters: filters.asReadonly(),
    set: change => write({ ...filters(), show: PAGE, ...change }),
    clear: () => write(NO_FILTERS),
  };
}
