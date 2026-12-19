import { Hono } from 'hono';
import type { AppEnv } from '../env.js';
import { ApiError } from '../errors.js';

const UPSTREAM_HOST = 'cf.geekdo-images.com';
const PREFIX = '/img/bgg/';

/**
 * These responses come from the app's own origin, where the login token is readable, so nothing a
 * browser could run may pass. SVG is left out because it can hold scripts.
 */
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'];
const HEADERS = {
  'Cache-Control': 'public, max-age=2592000',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; sandbox",
};
/** Part of the cache key. Change it with the rules above, so responses cached under older rules aren't used. */
const CACHE_VERSION = 2;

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

  const key = new Request(`${requestUrl.origin}${requestUrl.pathname}?v=${CACHE_VERSION}`);
  const cached = await caches.default.match(key);
  if (cached) return cached;

  // A followed redirect could lead to any host.
  const res = await fetch(upstream, { redirect: 'manual' });
  if (res.status >= 400) {
    await res.body?.cancel();
    throw new ApiError('Image not found', res.status as 404);
  }
  const type = res.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? '';
  if (!res.ok || !IMAGE_TYPES.includes(type)) {
    await res.body?.cancel();
    throw new ApiError('Not an image', 502);
  }
  const out = new Response(res.body, { status: res.status, headers: { ...HEADERS, 'Content-Type': type } });
  c.executionCtx.waitUntil(caches.default.put(key, out.clone()));
  return out;
});
