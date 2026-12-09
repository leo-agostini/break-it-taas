import app from '@adonisjs/core/services/app';
import { defineConfig, stores } from '@adonisjs/session';
import { resolveSessionCookie } from '#modules/identity/session_cookie';
import env from '#start/env';

/**
 * The session cookie is the only auth credential (ADR-008). In production the
 * frontend and the API are subdomains of SESSION_COOKIE_DOMAIN and the cookie
 * is scoped to it (ADR-010); see resolveSessionCookie for the attributes.
 */
const sessionConfig = defineConfig({
  enabled: true,
  cookieName: 'breakit-session',
  clearWithBrowser: false,

  /**
   * Idle lifetime. Every authenticated request touches the session, so an
   * active user is never logged out mid-work; seven days matches the refresh
   * token window the JWT setup used to offer.
   */
  age: '7d',

  cookie: resolveSessionCookie({
    sameSite: env.get('SESSION_SAMESITE'),
    secure: env.get('SESSION_SECURE'),
    domain: env.get('SESSION_COOKIE_DOMAIN'),
    inProduction: app.inProduction,
  }),

  store: env.get('SESSION_DRIVER'),

  stores: {
    cookie: stores.cookie(),
  },
});

export default sessionConfig;
