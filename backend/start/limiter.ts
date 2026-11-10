/*
|--------------------------------------------------------------------------
| HTTP limiters
|--------------------------------------------------------------------------
|
| Route middleware built with `limiter.define`. Login is not here: it limits
| failed attempts per email, which needs the request body, so
| SessionController applies it with `limiter.penalize`.
|
*/

import limiter from '@adonisjs/limiter/services/main';

/**
 * Signup hashes a password with argon2id, so a burst of signups is a cheap way
 * to burn CPU. Keyed by client address. Behind Cloud Run that address may be a
 * Google front end shared by many clients, so the limit is loose enough for a
 * classroom signing up together; invite-only signup (SIGNUP_ALLOWED_EMAILS) is
 * the real control on who gets an account.
 */
export const signupThrottle = limiter.define('signup', (ctx) => {
  return limiter
    .allowRequests(10)
    .every('1 minute')
    .usingKey(`signup:${ctx.request.ip()}`);
});

/**
 * Failed logins per email: 5 within 15 minutes locks that email for 15
 * minutes; a successful login clears the count. Keyed by email rather than
 * address because the client address behind a proxy can be shared or spoofed,
 * while the account under attack cannot.
 */
export const loginAttempts = () =>
  limiter.use({
    requests: 5,
    duration: '15 mins',
    blockDuration: '15 mins',
  });
