import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from './helpers.js';

const png = () => new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-type': 'image/png', 'set-cookie': 'a=b' } });

afterEach(() => vi.restoreAllMocks());

describe('image proxy', () => {
  it('proxies a geekdo image with a 30-day cache header', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => png());
    const res = await api('/img/bgg/abc/pic1.png');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('cache-control')).toBe('public, max-age=2592000');
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    expect(spy).toHaveBeenCalledTimes(1);
    expect(String(spy.mock.calls[0][0])).toBe('https://cf.geekdo-images.com/abc/pic1.png');
  });

  it('proxies a path with a colon after the first segment', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => png());
    const path = 'pic1__thumb/img/hash=/fit-in/200x150/filters:strip_icc()/pic1.jpg';
    const res = await api(`/img/bgg/${path}`);
    expect(res.status).toBe(200);
    expect(String(spy.mock.calls[0][0])).toBe(`https://cf.geekdo-images.com/${path}`);
  });

  it.each(['/img/bgg/..%2F..%2Fevil.com/x', '/img/bgg//evil.com/x', '/img/bgg/https:%2F%2Fevil.com/x', '/img/bgg/javascript:alert(1)', '/img/bgg/a%5Cb/x'])(
    'never fetches another host (%s)',
    async (path) => {
      const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => png());
      const res = await api(path);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: 'Invalid image path' });
      expect(spy).not.toHaveBeenCalled();
    },
  );

  it('serves the second request from the cache', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => png());
    const first = await api('/img/bgg/cache-test/pic.png');
    await first.arrayBuffer();
    const second = await api('/img/bgg/cache-test/pic.png');
    expect(second.status).toBe(200);
    expect(second.headers.get('content-type')).toBe('image/png');
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('turns an upstream failure into a JSON error with the same status', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('nope', { status: 404 }));
    const res = await api('/img/bgg/missing/pic.png');
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Image not found' });
  });

  it.each(['image/jpeg', 'image/webp', 'image/gif', 'image/avif', 'IMAGE/PNG; charset=binary'])('serves %s, locked down', async (type) => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('x', { headers: { 'content-type': type } }));
    const path = `/img/bgg/allowed/${encodeURIComponent(type)}`;
    for (const res of [await api(path), await api(path)]) {
      expect(res.status).toBe(200);
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      expect(res.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox");
      await res.arrayBuffer();
    }
  });

  it.each([
    ['HTML', () => new Response('<script>1</script>', { headers: { 'content-type': 'text/html' } })],
    ['SVG', () => new Response('<svg/>', { headers: { 'content-type': 'image/svg+xml' } })],
    ['no type', () => new Response(new Uint8Array([1]))],
    ['a redirect', () => new Response(null, { status: 302, headers: { location: 'https://evil.com/x.png' } })],
  ])('refuses %s with an uncached 502', async (name, upstream) => {
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => upstream());
    const path = `/img/bgg/refused/${encodeURIComponent(name)}`;
    for (let i = 0; i < 2; i++) {
      const res = await api(path);
      expect(res.status).toBe(502);
      expect(res.headers.get('cache-control')).toBeNull();
      expect(res.headers.get('location')).toBeNull();
      expect(await res.json()).toEqual({ error: 'Not an image' });
    }
    expect(spy).toHaveBeenCalledTimes(2);
    expect(spy.mock.calls[0][1]).toMatchObject({ redirect: 'manual' });
  });

  it('ignores responses cached before the rules existed', async () => {
    const url = 'https://bg.test/img/bgg/old/pic.png';
    await caches.default.put(
      new Request(url),
      new Response('<script>1</script>', { headers: { 'content-type': 'text/html', 'cache-control': 'public, max-age=2592000' } }),
    );
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => png());
    const res = await api('/img/bgg/old/pic.png');
    expect(res.headers.get('content-type')).toBe('image/png');
    await res.arrayBuffer();
  });

  it('still returns JSON 404 for unknown API paths', async () => {
    const res = await api('/api/nope');
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Not found' });
  });
});
