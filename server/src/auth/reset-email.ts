import type { Env } from '../env.js';
import { ApiError } from '../errors.js';

/** Whether a reset link can reach anyone. Development needs no key: the link goes to the console. */
export function assertCanSendEmail(env: Env): void {
  if (env.RESEND_API_KEY || env.ENVIRONMENT === 'development') return;
  console.error('RESEND_API_KEY must be set to send password reset emails.');
  throw new ApiError('Password reset isn’t available right now', 503);
}

/** Emails the link that sets a new password. Throws when it couldn't be sent, without the address or the link. */
export async function sendResetEmail(env: Env, to: string, token: string): Promise<void> {
  // After the #, so the token never reaches a server log or another site.
  const path = `/reset-password#${token}`;
  if (!env.RESEND_API_KEY) {
    console.log(`Password reset link: ${path}`);
    return;
  }
  const link = `${env.APP_URL}${path}`;
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      from: env.EMAIL_FROM,
      to: [to],
      subject: 'Set a new BgTracker password',
      text: [
        'Someone asked to reset the password of your BgTracker account. To set a new one, open this link within an hour:',
        link,
        'If this wasn’t you, ignore this email. Your password stays the same.',
      ].join('\n\n'),
      html: [
        '<p>Someone asked to reset the password of your BgTracker account. To set a new one, open this link within an hour:</p>',
        `<p><a href="${link}">Set a new password</a></p>`,
        '<p>If this wasn’t you, ignore this email. Your password stays the same.</p>',
      ].join('\n'),
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Resend answered ${res.status}`);
}
