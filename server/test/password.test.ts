import { describe, expect, it } from 'vitest';
import { DUMMY_HASH, hashPassword, verifyPassword } from '../src/auth/password.js';

describe('password hashing', () => {
  it('round-trips', async () => {
    const h = await hashPassword('hunter22');
    expect(h).toMatch(/^pbkdf2_sha256\$100000\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
    expect(await verifyPassword('hunter22', h)).toBe(true);
  });

  it('rejects a wrong password', async () => {
    expect(await verifyPassword('wrong', await hashPassword('hunter22'))).toBe(false);
  });

  it('uses a fresh salt each time', async () => {
    expect(await hashPassword('same')).not.toBe(await hashPassword('same'));
  });

  it.each([
    '',
    'garbage',
    'pbkdf2_sha256$abc$x$y',
    'bcrypt$100000$c2FsdA==$aGFzaA==',
    'pbkdf2_sha256$200000$c2FsdA==$aGFzaA==',
    'pbkdf2_sha256$0$c2FsdA==$aGFzaA==',
    'pbkdf2_sha256$100000$!!!$aGFzaA==',
  ])('returns false, never throws, for malformed stored hash %s', async (stored) => {
    await expect(verifyPassword('x', stored)).resolves.toBe(false);
  });

  it('DUMMY_HASH is well-formed', async () => {
    expect(DUMMY_HASH.startsWith('pbkdf2_sha256$100000$')).toBe(true);
    expect(await verifyPassword('anything', DUMMY_HASH)).toBe(false);
  });
});
