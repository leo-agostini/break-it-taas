import { normalizeEmail } from '#modules/identity/domain/user_profile';
import {
  ConfigurationError,
  SignupNotAllowedError,
} from '#modules/shared/domain/errors';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DOMAIN_PATTERN = /^@[^\s@]+\.[^\s@]+$/;

/**
 * Who may create an account. Signup is otherwise open, and every account can
 * start load tests, so a public deployment keeps it invite-only.
 *
 * Entries are exact addresses (`ada@example.com`) or a whole domain
 * (`@university.edu`, that domain only, not its subdomains).
 */
export class SignupAllowlist {
  private constructor(
    private readonly emails: ReadonlySet<string>,
    private readonly domains: ReadonlySet<string>,
  ) {}

  /** Comma-separated entries; undefined when nothing is configured. */
  static parse(raw: string | undefined): SignupAllowlist | undefined {
    const entries = (raw ?? '')
      .split(',')
      .map((entry) => normalizeEmail(entry))
      .filter(Boolean);

    if (entries.length === 0) {
      return undefined;
    }

    const emails = new Set<string>();
    const domains = new Set<string>();

    for (const entry of entries) {
      if (DOMAIN_PATTERN.test(entry)) {
        domains.add(entry.slice(1));
      } else if (EMAIL_PATTERN.test(entry)) {
        emails.add(entry);
      } else {
        throw new ConfigurationError(
          `Invalid SIGNUP_ALLOWED_EMAILS entry "${entry}": expected an email such as "ada@example.com" or a domain such as "@example.com".`,
        );
      }
    }

    return new SignupAllowlist(emails, domains);
  }

  allows(email: string): boolean {
    const normalized = normalizeEmail(email);
    const domain = normalized.slice(normalized.lastIndexOf('@') + 1);
    return this.emails.has(normalized) || this.domains.has(domain);
  }
}

/** No allowlist means open signup (local development). */
export function assertSignupAllowed(
  email: string,
  allowlist: SignupAllowlist | undefined,
): void {
  if (allowlist && !allowlist.allows(email)) {
    throw new SignupNotAllowedError();
  }
}
