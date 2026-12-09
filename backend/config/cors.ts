import { defineConfig } from '@adonisjs/cors';
import { parseAllowedOrigins } from '#modules/shared/http/origin_policy';
import env from '#start/env';

/**
 * Credentials (the session cookie) ride on every cross-origin request, so the
 * origin must be an explicit allowlist: browsers reject
 * `Access-Control-Allow-Origin: *` together with credentials. `*` is accepted
 * here only as a local-dev shortcut that reflects the request Origin back.
 */
const allowedOrigins = parseAllowedOrigins(env.get('CORS_ORIGIN'));
const origin = allowedOrigins === '*' ? true : [...allowedOrigins];

const corsConfig = defineConfig({
  enabled: true,
  origin,
  methods: ['GET', 'HEAD', 'POST', 'OPTIONS'],
  headers: ['Content-Type', 'Authorization', 'Cookie'],
  exposeHeaders: [],
  credentials: true,
  maxAge: 90,
});

export default corsConfig;
