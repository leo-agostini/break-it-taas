const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export type AllowedOrigins = '*' | readonly string[];

/**
 * CORS_ORIGIN as a list. Unset or `*` means any origin, a local-development
 * convenience (see config/cors.ts).
 */
export function parseAllowedOrigins(raw: string | undefined): AllowedOrigins {
  const value = (raw ?? '*').trim();
  if (value === '*') {
    return '*';
  }
  return value
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}

/**
 * CSRF defence by origin verification (OWASP "verify origin with standard
 * headers"), in place of synchronizer tokens. Browsers attach an Origin header
 * to every state-changing request, so a request a page on another origin
 * makes the user's browser send (a hidden form on a sibling subdomain
 * included, which SameSite=Lax does not stop) is rejected before it runs.
 *
 * A request without Origin did not come from a page: the runner callback
 * (signed with HMAC), the frontend's server-side loaders, curl. None of those
 * can borrow a browser's session cookie, so there is nothing to forge.
 */
export function isRequestOriginAllowed(request: {
  method: string;
  origin: string | undefined;
  allowed: AllowedOrigins;
}): boolean {
  if (!STATE_CHANGING_METHODS.has(request.method.toUpperCase())) {
    return true;
  }
  if (request.origin === undefined || request.allowed === '*') {
    return true;
  }
  return request.allowed.includes(request.origin);
}
