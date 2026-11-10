import type { HttpContext } from '@adonisjs/core/http';
import type { NextFn } from '@adonisjs/core/types/http';
import { CrossOriginRequestError } from '#modules/shared/domain/errors';
import {
  isRequestOriginAllowed,
  parseAllowedOrigins,
} from '#modules/shared/http/origin_policy';
import env from '#start/env';

/**
 * Rejects state-changing requests sent by pages on origins outside
 * CORS_ORIGIN; see isRequestOriginAllowed. Runs before the body is parsed.
 */
export default class OriginCheckMiddleware {
  handle(ctx: HttpContext, next: NextFn) {
    const allowed = isRequestOriginAllowed({
      method: ctx.request.method(),
      origin: ctx.request.header('origin'),
      allowed: parseAllowedOrigins(env.get('CORS_ORIGIN')),
    });
    if (!allowed) {
      throw new CrossOriginRequestError();
    }
    return next();
  }
}
