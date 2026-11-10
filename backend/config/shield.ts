import { defineConfig } from '@adonisjs/shield';

/**
 * Security headers for a JSON-only API. The frontend is a separate server and
 * sets its own headers; nothing here applies to its pages.
 */
const shieldConfig = defineConfig({
  /**
   * The API never serves a document, so nothing may load or embed one of its
   * responses.
   */
  csp: {
    enabled: true,
    directives: {
      defaultSrc: [`'none'`],
      frameAncestors: [`'none'`],
    },
    reportOnly: false,
  },

  /**
   * Off on purpose: CSRF is covered by SameSite=Lax plus the Origin check in
   * #middleware/origin_check_middleware (ADR-010). Shield's synchronizer token
   * would need the browser to fetch a token before its first POST, and the
   * frontend's first API calls (the login page's session check) run on its
   * server, so the browser would never hold one.
   */
  csrf: {
    enabled: false,
    exceptRoutes: [],
    enableXsrfCookie: false,
    methods: ['POST', 'PUT', 'PATCH', 'DELETE'],
  },

  xFrame: {
    enabled: true,
    action: 'DENY',
  },

  /**
   * Browsers only honour HSTS over HTTPS, so it is inert on local http.
   */
  hsts: {
    enabled: true,
    maxAge: '180 days',
    includeSubDomains: true,
  },

  contentTypeSniffing: {
    enabled: true,
  },
});

export default shieldConfig;
