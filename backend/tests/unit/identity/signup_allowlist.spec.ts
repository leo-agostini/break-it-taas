import { test } from '@japa/runner';
import {
  SignupAllowlist,
  assertSignupAllowed,
} from '#modules/identity/domain/signup_allowlist';
import {
  ConfigurationError,
  SignupNotAllowedError,
} from '#modules/shared/domain/errors';

test.group('SignupAllowlist.parse', () => {
  test('returns undefined when nothing is configured', ({ expect }) => {
    expect(SignupAllowlist.parse(undefined)).toBeUndefined();
    expect(SignupAllowlist.parse('')).toBeUndefined();
    expect(SignupAllowlist.parse(' , ')).toBeUndefined();
  });

  test('rejects an entry that is neither an email nor "@domain"', ({
    expect,
  }) => {
    expect(() => SignupAllowlist.parse('example.com')).toThrow(
      ConfigurationError,
    );
    expect(() => SignupAllowlist.parse('@')).toThrow(ConfigurationError);
  });
});

test.group('SignupAllowlist.allows', () => {
  test('allows an exact email, ignoring case and surrounding space', ({
    expect,
  }) => {
    const allowlist = SignupAllowlist.parse('Ada@Example.com');

    expect(allowlist?.allows(' ada@example.COM ')).toBe(true);
    expect(allowlist?.allows('grace@example.com')).toBe(false);
  });

  test('an "@domain" entry allows every address at that domain', ({
    expect,
  }) => {
    const allowlist = SignupAllowlist.parse('@university.edu');

    expect(allowlist?.allows('student@university.edu')).toBe(true);
    expect(allowlist?.allows('student@sub.university.edu')).toBe(false);
    expect(allowlist?.allows('student@evil-university.edu')).toBe(false);
  });

  test('accepts any of several comma-separated entries', ({ expect }) => {
    const allowlist = SignupAllowlist.parse('ada@example.com, @university.edu');

    expect(allowlist?.allows('ada@example.com')).toBe(true);
    expect(allowlist?.allows('prof@university.edu')).toBe(true);
    expect(allowlist?.allows('someone@else.com')).toBe(false);
  });
});

test.group('assertSignupAllowed', () => {
  test('allows every email when no allowlist is configured', ({ expect }) => {
    expect(() =>
      assertSignupAllowed('anyone@anywhere.test', undefined),
    ).not.toThrow();
  });

  test('throws SignupNotAllowedError for an email outside the list', ({
    expect,
  }) => {
    const allowlist = SignupAllowlist.parse('@university.edu');

    expect(() => assertSignupAllowed('x@else.com', allowlist)).toThrow(
      SignupNotAllowedError,
    );
  });
});
