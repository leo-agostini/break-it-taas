import env from '#start/env';
import {
  TargetAllowlist,
  assertTargetAllowed,
} from '../domain/target_allowlist.js';

/**
 * Applies this deployment's TARGET_ALLOWED_HOSTS to a target URL. Read on each
 * call, not at boot, so the setting is the one in force when a run is queued.
 */
export function assertTargetAllowedHere(baseUrl: string): void {
  assertTargetAllowed(
    baseUrl,
    TargetAllowlist.parse(env.get('TARGET_ALLOWED_HOSTS')),
  );
}
