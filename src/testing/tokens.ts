/** Builds an unsigned JWT-shaped token whose payload carries the given `exp` (seconds since epoch). */
export function fakeToken(exp: number, extra: Record<string, unknown> = {}): string {
  const encode = (value: object) =>
    btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ userId: 'u1', exp, ...extra })}.sig`;
}
