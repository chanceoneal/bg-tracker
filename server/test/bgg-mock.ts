import { vi, type MockInstance } from 'vitest';

type Route = string | Response | (() => Response);

export type BggRoutes = {
  search?: Route;
  thing?: (ids: number[]) => string | Response;
  collection?: (params: URLSearchParams) => string | Response;
};

function toResponse(value: string | Response): Response {
  return typeof value === 'string' ? new Response(value) : value;
}

/** Spies on globalThis.fetch and answers BGG XML API calls; other URLs go to the real fetch. */
export function mockBgg(routes: BggRoutes): MockInstance {
  const realFetch = globalThis.fetch.bind(globalThis);
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = new URL(new Request(input, init).url);
    if (url.hostname === 'boardgamegeek.com' && url.pathname === '/xmlapi2/search' && routes.search !== undefined) {
      const route = routes.search;
      return typeof route === 'function' ? route() : toResponse(route).clone();
    }
    if (url.hostname === 'boardgamegeek.com' && url.pathname === '/xmlapi2/thing' && routes.thing) {
      const ids = (url.searchParams.get('id') ?? '').split(',').filter(Boolean).map(Number);
      return toResponse(routes.thing(ids));
    }
    if (url.hostname === 'boardgamegeek.com' && url.pathname === '/xmlapi2/collection' && routes.collection) {
      return toResponse(routes.collection(url.searchParams));
    }
    return realFetch(input, init);
  });
}
