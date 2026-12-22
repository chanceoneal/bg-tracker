const KEY = 'returnTo';

/** Remembers an invite to come back to after logging in or registering in this tab. */
export function rememberInvite(token: string): void {
  sessionStorage.setItem(KEY, `/invite/${encodeURIComponent(token)}`);
}

/** Where to go after logging in, once; null for the usual place. */
export function takeReturnTo(): string | null {
  const path = sessionStorage.getItem(KEY);
  sessionStorage.removeItem(KEY);
  return path?.startsWith('/invite/') ? path : null;
}
