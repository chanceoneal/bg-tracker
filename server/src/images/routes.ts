import { Hono } from 'hono';
import type { AppEnv } from '../env.js';
import { ApiError } from '../errors.js';

const UPSTREAM_HOST = 'cf.geekdo-images.com';
const PREFIX = '/img/bgg/';
const CACHE_CONTROL = 'public, max-age=2592000';

/** Builds the upstream URL, or returns null when the path could reach another host or directory. */
function upstreamUrl(pathname: string): URL | null {
  let rest: string;
  try {
    rest = decodeURIComponent(pathname.slice(PREFIX.length));
  } catch {
    return null;
  }
  if (!rest || /^[a-z][a-z0-9+.-]*:/i.test(rest) || rest.includes('\\') || rest.split('/').some((s) => s === '' || s === '..' || s === '.')) {
    return null;
  }
  const url = new URL(rest, `https://${UPSTREAM_HOST}/`);
  return url.protocol === 'https:' && url.host === UPSTREAM_HOST ? url : null;
}

export const imageRoutes = new Hono<AppEnv>().get('/bgg/*', async (c) => {
  const requestUrl = new URL(c.req.url);
  const upstream = upstreamUrl(requestUrl.pathname);
  if (!upstream) throw new ApiError('Invalid image path', 400);

  const key = new Request(requestUrl.origin + requestUrl.pathname);
  const cached = await caches.default.match(key);
  if (cached) return cached;

  const res = await fetch(upstream);
  if (!res.ok) {
    await res.body?.cancel();
    throw new ApiError('Image not found', res.status as 404);
  }
  const headers = new Headers({ 'Cache-Control': CACHE_CONTROL });
  const type = res.headers.get('content-type');
  if (type) headers.set('Content-Type', type);
  const out = new Response(res.body, { status: res.status, headers });
  c.executionCtx.waitUntil(caches.default.put(key, out.clone()));
  return out;
});
