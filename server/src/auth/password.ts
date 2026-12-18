const ALGORITHM = 'pbkdf2_sha256';
// Workers WebCrypto refuses PBKDF2 above 100,000 iterations.
const ITERATIONS = 100_000;
const SALT_BYTES = 16;
const KEY_BITS = 256;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

function toBase64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}

function fromBase64(text: string): Uint8Array {
  if (!BASE64.test(text)) throw new Error('not base64');
  return Uint8Array.from(atob(text), (ch) => ch.charCodeAt(0));
}

async function derive(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, KEY_BITS);
  return new Uint8Array(bits);
}

/** Hashes a password as `pbkdf2_sha256$<iterations>$<salt b64>$<hash b64>`. */
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const hash = await derive(password, salt, ITERATIONS);
  return `${ALGORITHM}$${ITERATIONS}$${toBase64(salt)}$${toBase64(hash)}`;
}

/** Checks a password against a stored hash. Any malformed hash is a mismatch, never an error. */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  try {
    const [algorithm, iterationsText, saltText, hashText, ...rest] = stored.split('$');
    if (algorithm !== ALGORITHM || rest.length > 0 || !/^\d+$/.test(iterationsText ?? '')) return false;
    const iterations = Number(iterationsText);
    if (iterations < 1 || iterations > ITERATIONS) return false;
    const salt = fromBase64(saltText ?? '');
    const expected = fromBase64(hashText ?? '');
    const actual = await derive(password, salt, iterations);
    if (actual.byteLength !== expected.byteLength) return false;
    return crypto.subtle.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

/** A real hash of a random, discarded password, checked when the email is unknown so timing doesn't reveal it. */
export const DUMMY_HASH = 'pbkdf2_sha256$100000$g3gKNUYip5rz1AIgo59OoA==$y0CK6l7EoSWHmx+aIQtwLyOgF+hknMcBEqUVU5Cfqtw=';
