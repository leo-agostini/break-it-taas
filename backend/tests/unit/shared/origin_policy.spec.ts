import { test } from '@japa/runner';
import {
  isRequestOriginAllowed,
  parseAllowedOrigins,
} from '#modules/shared/http/origin_policy';

test.group('parseAllowedOrigins', () => {
  test('treats unset and "*" as any origin', ({ expect }) => {
    expect(parseAllowedOrigins(undefined)).toBe('*');
    expect(parseAllowedOrigins(' * ')).toBe('*');
  });

  test('splits and trims a comma-separated list', ({ expect }) => {
    expect(
      parseAllowedOrigins(' https://app.example.com ,http://localhost:3000,'),
    ).toEqual(['https://app.example.com', 'http://localhost:3000']);
  });
});

test.group('isRequestOriginAllowed', () => {
  const allowed = ['https://app.example.com'];

  test('allows a state-changing request from an allowed origin', ({
    expect,
  }) => {
    expect(
      isRequestOriginAllowed({
        method: 'POST',
        origin: 'https://app.example.com',
        allowed,
      }),
    ).toBe(true);
  });

  test('rejects a state-changing request from another origin, sibling subdomains included', ({
    expect,
  }) => {
    for (const origin of ['https://evil.test', 'https://evil.example.com']) {
      expect(isRequestOriginAllowed({ method: 'POST', origin, allowed })).toBe(
        false,
      );
    }
  });

  test('rejects the opaque "null" origin', ({ expect }) => {
    expect(
      isRequestOriginAllowed({ method: 'DELETE', origin: 'null', allowed }),
    ).toBe(false);
  });

  test('allows requests without an Origin header (non-browser clients)', ({
    expect,
  }) => {
    // The runner callback and the frontend's SSR loaders send none, and a
    // client that sends none is not a browser riding the user's cookie.
    expect(
      isRequestOriginAllowed({ method: 'POST', origin: undefined, allowed }),
    ).toBe(true);
  });

  test('does not check safe methods', ({ expect }) => {
    expect(
      isRequestOriginAllowed({
        method: 'GET',
        origin: 'https://evil.test',
        allowed,
      }),
    ).toBe(true);
  });

  test('allows every origin when the allowlist is "*" (local development)', ({
    expect,
  }) => {
    expect(
      isRequestOriginAllowed({
        method: 'POST',
        origin: 'https://evil.test',
        allowed: '*',
      }),
    ).toBe(true);
  });
});
