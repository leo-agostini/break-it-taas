export type SessionSameSite = 'lax' | 'strict' | 'none';

export interface SessionCookieSettings {
  sameSite?: SessionSameSite;
  secure?: boolean;
  /**
   * Parent domain shared by the frontend and the API (e.g. `example.com` for
   * `app.example.com` + `api.example.com`). Unset keeps the cookie host-only.
   */
  domain?: string;
  inProduction: boolean;
}

export interface SessionCookieOptions {
  path: string;
  httpOnly: boolean;
  secure: boolean;
  sameSite: SessionSameSite;
  domain?: string;
}

/**
 * Cookie attributes for the session cookie, the only auth credential
 * (ADR-008).
 *
 * `domain` exists for the frontend's SSR loaders: they forward the cookie the
 * browser sent to the *frontend's* host. A host-only cookie set by the API
 * never reaches that host, so every protected loader would see no session.
 * Scoping it to the shared parent domain fixes that (ADR-010). Locally the
 * problem is invisible, because cookies ignore ports.
 */
export function resolveSessionCookie(
  settings: SessionCookieSettings,
): SessionCookieOptions {
  const sameSite = settings.sameSite ?? 'lax';
  const domain = settings.domain?.trim();

  return {
    path: '/',
    httpOnly: true,
    // Browsers reject SameSite=None without Secure.
    secure: (settings.secure ?? settings.inProduction) || sameSite === 'none',
    sameSite,
    ...(domain ? { domain } : {}),
  };
}
