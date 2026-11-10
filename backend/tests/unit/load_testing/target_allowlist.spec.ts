import { test } from '@japa/runner';
import {
  TargetAllowlist,
  assertTargetAllowed,
} from '#modules/load_testing/domain/target_allowlist';
import {
  ConfigurationError,
  TargetNotAllowedError,
} from '#modules/shared/domain/errors';

test.group('TargetAllowlist.parse', () => {
  test('returns undefined when nothing is configured', ({ expect }) => {
    expect(TargetAllowlist.parse(undefined)).toBeUndefined();
    expect(TargetAllowlist.parse('')).toBeUndefined();
    expect(TargetAllowlist.parse(' , ')).toBeUndefined();
  });

  test('rejects an entry that is a URL rather than a host', ({ expect }) => {
    expect(() => TargetAllowlist.parse('https://example.com')).toThrow(
      ConfigurationError,
    );
  });

  test('rejects an entry with a port', ({ expect }) => {
    expect(() => TargetAllowlist.parse('example.com:8080')).toThrow(
      ConfigurationError,
    );
  });

  test('rejects a wildcard anywhere but a leading "*."', ({ expect }) => {
    expect(() => TargetAllowlist.parse('api.*.example.com')).toThrow(
      ConfigurationError,
    );
    expect(() => TargetAllowlist.parse('*')).toThrow(ConfigurationError);
  });
});

test.group('TargetAllowlist.allows', () => {
  test('allows an exact host, ignoring scheme, port and path', ({ expect }) => {
    const allowlist = TargetAllowlist.parse('target.example.com');

    expect(allowlist?.allows('https://target.example.com')).toBe(true);
    expect(allowlist?.allows('http://target.example.com:8080/health')).toBe(
      true,
    );
  });

  test('matches hosts case-insensitively', ({ expect }) => {
    const allowlist = TargetAllowlist.parse('Target.Example.com');

    expect(allowlist?.allows('https://TARGET.example.COM')).toBe(true);
  });

  test('rejects a host that only ends with an allowed host', ({ expect }) => {
    const allowlist = TargetAllowlist.parse('example.com');

    expect(allowlist?.allows('https://evil-example.com')).toBe(false);
    expect(allowlist?.allows('https://api.example.com')).toBe(false);
  });

  test('a "*." entry allows subdomains but not the apex', ({ expect }) => {
    const allowlist = TargetAllowlist.parse('*.run.app');

    expect(allowlist?.allows('https://breakit-target-abc.a.run.app')).toBe(
      true,
    );
    expect(allowlist?.allows('https://run.app')).toBe(false);
    expect(allowlist?.allows('https://notrun.app')).toBe(false);
  });

  test('accepts any of several comma-separated entries', ({ expect }) => {
    const allowlist = TargetAllowlist.parse(' a.example.com , 172.18.0.1 ');

    expect(allowlist?.allows('http://172.18.0.1:8080')).toBe(true);
    expect(allowlist?.allows('https://a.example.com')).toBe(true);
    expect(allowlist?.allows('https://b.example.com')).toBe(false);
  });

  test('does not allow an unparseable URL', ({ expect }) => {
    const allowlist = TargetAllowlist.parse('example.com');

    expect(allowlist?.allows('not a url')).toBe(false);
  });

  test('does not allow userinfo tricks that hide the real host', ({
    expect,
  }) => {
    const allowlist = TargetAllowlist.parse('example.com');

    expect(allowlist?.allows('https://example.com@evil.test')).toBe(false);
  });
});

test.group('assertTargetAllowed', () => {
  test('allows every target when no allowlist is configured', ({ expect }) => {
    expect(() =>
      assertTargetAllowed('https://anything.test', undefined),
    ).not.toThrow();
  });

  test('throws TargetNotAllowedError naming the rejected host', ({
    expect,
  }) => {
    const allowlist = TargetAllowlist.parse('target.example.com');

    expect(() =>
      assertTargetAllowed('https://victim.test/login', allowlist),
    ).toThrow(TargetNotAllowedError);
    expect(() =>
      assertTargetAllowed('https://victim.test/login', allowlist),
    ).toThrow(/victim\.test/);
  });
});
