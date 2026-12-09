import {
  ConfigurationError,
  TargetNotAllowedError,
} from '#modules/shared/domain/errors';

const HOST_PATTERN = /^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)*$/;

/**
 * The hosts a load test may target. A load-testing service that runs against
 * any URL is a free traffic generator against anyone's site, so a public
 * deployment restricts targets to hosts it controls.
 *
 * Entries are bare hosts (`target.example.com`, `172.18.0.1`) or a leading
 * wildcard (`*.example.com`, subdomains only). Scheme, port and path of the
 * target URL are not part of the match.
 *
 * This is the application-level check. Blocking internal address ranges
 * (metadata server, VPC) is the runner NetworkPolicy's job: a DNS answer can
 * change after this check runs, a packet filter cannot be talked around.
 */
export class TargetAllowlist {
  private constructor(
    private readonly exactHosts: ReadonlySet<string>,
    private readonly wildcardSuffixes: readonly string[],
  ) {}

  /** Comma-separated entries; undefined when nothing is configured. */
  static parse(raw: string | undefined): TargetAllowlist | undefined {
    const entries = (raw ?? '')
      .split(',')
      .map((entry) => entry.trim().toLowerCase().replace(/\.$/, ''))
      .filter(Boolean);

    if (entries.length === 0) {
      return undefined;
    }

    const exactHosts = new Set<string>();
    const wildcardSuffixes: string[] = [];

    for (const entry of entries) {
      if (!HOST_PATTERN.test(entry)) {
        throw new ConfigurationError(
          `Invalid TARGET_ALLOWED_HOSTS entry "${entry}": expected a host such as "target.example.com" or "*.example.com".`,
        );
      }
      if (entry.startsWith('*.')) {
        wildcardSuffixes.push(entry.slice(1));
      } else {
        exactHosts.add(entry);
      }
    }

    return new TargetAllowlist(exactHosts, wildcardSuffixes);
  }

  allows(baseUrl: string): boolean {
    const host = hostOf(baseUrl);
    if (!host) {
      return false;
    }
    return (
      this.exactHosts.has(host) ||
      this.wildcardSuffixes.some((suffix) => host.endsWith(suffix))
    );
  }
}

/** No allowlist means no restriction (local development). */
export function assertTargetAllowed(
  baseUrl: string,
  allowlist: TargetAllowlist | undefined,
): void {
  if (allowlist && !allowlist.allows(baseUrl)) {
    throw new TargetNotAllowedError(hostOf(baseUrl) ?? baseUrl);
  }
}

function hostOf(baseUrl: string): string | undefined {
  try {
    // WHATWG URL resolves userinfo, so `https://ok.com@evil.test` is evil.test.
    return new URL(baseUrl).hostname.toLowerCase().replace(/\.$/, '');
  } catch {
    return undefined;
  }
}
