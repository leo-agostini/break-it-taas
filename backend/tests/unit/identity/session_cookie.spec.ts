import { test } from '@japa/runner';
import { resolveSessionCookie } from '#modules/identity/session_cookie';

test.group('resolveSessionCookie', () => {
  test('is host-only (no Domain) when no cookie domain is configured', ({
    expect,
  }) => {
    const cookie = resolveSessionCookie({ inProduction: true });

    expect(cookie).not.toHaveProperty('domain');
  });

  test('treats a blank cookie domain as not configured', ({ expect }) => {
    const cookie = resolveSessionCookie({ domain: '  ', inProduction: true });

    expect(cookie).not.toHaveProperty('domain');
  });

  test('scopes the cookie to the parent domain shared by frontend and API', ({
    expect,
  }) => {
    // app.example.com and api.example.com both receive it, so the frontend's
    // SSR loaders can forward it to the API.
    const cookie = resolveSessionCookie({
      domain: 'example.com',
      inProduction: true,
    });

    expect(cookie.domain).toBe('example.com');
  });

  test('trims surrounding whitespace from the cookie domain', ({ expect }) => {
    const cookie = resolveSessionCookie({
      domain: ' example.com ',
      inProduction: true,
    });

    expect(cookie.domain).toBe('example.com');
  });

  test('defaults to SameSite=Lax', ({ expect }) => {
    const cookie = resolveSessionCookie({ inProduction: false });

    expect(cookie.sameSite).toBe('lax');
  });

  test('defaults Secure to whether the app runs in production', ({
    expect,
  }) => {
    expect(resolveSessionCookie({ inProduction: true }).secure).toBe(true);
    expect(resolveSessionCookie({ inProduction: false }).secure).toBe(false);
  });

  test('lets an explicit Secure setting override the production default', ({
    expect,
  }) => {
    const cookie = resolveSessionCookie({ secure: false, inProduction: true });

    expect(cookie.secure).toBe(false);
  });

  test('forces Secure when SameSite is none, as browsers require', ({
    expect,
  }) => {
    const cookie = resolveSessionCookie({
      sameSite: 'none',
      secure: false,
      inProduction: false,
    });

    expect(cookie.secure).toBe(true);
  });

  test('is always httpOnly and scoped to the root path', ({ expect }) => {
    const cookie = resolveSessionCookie({ inProduction: true });

    expect(cookie.httpOnly).toBe(true);
    expect(cookie.path).toBe('/');
  });
});
