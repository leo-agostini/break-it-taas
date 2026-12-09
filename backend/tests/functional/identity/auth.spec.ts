import testUtils from '@adonisjs/core/services/test_utils';
import limiter from '@adonisjs/limiter/services/main';
import type { ApiClient } from '@japa/api-client';
import { test } from '@japa/runner';
import User from '#modules/identity/models/user';
import env from '#start/env';

const signup = {
  name: 'Ada Lovelace',
  nickname: 'ada',
  email: 'Ada@Example.com',
  password: 'Str0ng!Passw0rd',
};

test.group('identity / signup', (group) => {
  group.each.setup(async () => {
    await limiter.clear(['memory']);
    return testUtils.db().truncate();
  });

  test('creates a user and returns its public profile', async ({
    client,
    assert,
  }) => {
    const response = await client.post('/api/users').json(signup);

    response.assertStatus(201);
    const body = response.body();
    assert.properties(body, [
      'id',
      'name',
      'nickname',
      'photoUrl',
      'email',
      'orgId',
      'role',
      'createdAt',
    ]);
    assert.equal(body.email, 'ada@example.com');
    assert.isNull(body.orgId);
    assert.notProperty(body, 'passwordHash');
    assert.match(body.createdAt, /Z$/);

    const stored = await User.findByOrFail('email', 'ada@example.com');
    assert.notEqual(stored.passwordHash, signup.password);
    assert.match(stored.passwordHash, /^\$argon2id\$/);
  });

  test('rejects an email that is already registered', async ({ client }) => {
    await client.post('/api/users').json(signup);
    const response = await client
      .post('/api/users')
      .json({ ...signup, email: ' ada@example.com ' });

    response.assertStatus(409);
    response.assertBodyContains({
      error: { message: 'Email is already registered' },
    });
  });

  test('reports which password rule failed', async ({ client }) => {
    const response = await client
      .post('/api/users')
      .json({ ...signup, password: 'alllowercase1!' });

    response.assertStatus(422);
    response.assertBodyContains({
      error: {
        code: 'VALIDATION_ERROR',
        message:
          'password: Password must contain at least one uppercase letter',
      },
    });
  });
});

test.group('identity / session', (group) => {
  group.each.setup(async () => {
    await limiter.clear(['memory']);
    return testUtils.db().truncate();
  });

  test('login sets the session cookie and returns the user', async ({
    client,
    assert,
  }) => {
    await client.post('/api/users').json(signup);

    const response = await client
      .post('/api/login')
      .json({ email: 'ADA@example.com', password: signup.password });

    response.assertStatus(200);
    assert.equal(response.body().user.email, 'ada@example.com');
    assert.exists(response.cookie('breakit-session'));
  });

  test('login with a wrong password is a 401', async ({ client }) => {
    await client.post('/api/users').json(signup);

    const response = await client
      .post('/api/login')
      .json({ email: signup.email, password: 'Wr0ng!Password' });

    response.assertStatus(401);
    response.assertBodyContains({
      error: {
        code: 'AUTHENTICATION_ERROR',
        message: 'Invalid email or password',
      },
    });
  });

  test('auth/check answers for a logged-in session', async ({ client }) => {
    await client.post('/api/users').json(signup);
    const user = await User.findByOrFail('email', 'ada@example.com');

    const response = await client.get('/api/auth/check').loginAs(user);

    response.assertStatus(200);
    response.assertBody({
      authenticated: true,
      user: { id: user.id, orgId: null },
    });
  });

  test('auth/check is a 401 without a session', async ({ client }) => {
    const response = await client.get('/api/auth/check');

    response.assertStatus(401);
    response.assertBodyContains({ error: { code: 'AUTHENTICATION_ERROR' } });
  });

  test('logout ends the session', async ({ client }) => {
    await client.post('/api/users').json(signup);
    const user = await User.findByOrFail('email', 'ada@example.com');

    const response = await client.post('/api/auth/logout').loginAs(user);

    response.assertStatus(204);
  });
});

test.group('shared / http', (group) => {
  group.each.setup(() => () => env.set('CORS_ORIGIN', '*'));

  test('health reports postgres', async ({ client }) => {
    const response = await client.get('/api/health');
    response.assertStatus(200);
    response.assertBody({ status: 'ok', services: { postgres: 'up' } });
  });

  test('unknown routes keep the not_found body', async ({ client }) => {
    const response = await client.get('/api/nope');
    response.assertStatus(404);
    response.assertBody({ status: 'not_found' });
  });

  test('sends the security headers', async ({ client }) => {
    const response = await client.get('/api/health');

    response.assertHeader('x-frame-options', 'DENY');
    response.assertHeader('x-content-type-options', 'nosniff');
    response.assertHeader(
      'strict-transport-security',
      'max-age=15552000; includeSubDomains',
    );
    response.assertHeader(
      'content-security-policy',
      "default-src 'none';frame-ancestors 'none'",
    );
  });

  test('rejects a state-changing request from a foreign origin', async ({
    client,
  }) => {
    env.set('CORS_ORIGIN', 'https://app.example.com');

    const response = await client
      .post('/api/login')
      .header('origin', 'https://evil.example.com')
      .json({ email: signup.email, password: signup.password });

    response.assertStatus(403);
    response.assertBodyContains({
      error: {
        code: 'AUTHORIZATION_ERROR',
        message: 'Cross-origin request rejected',
      },
    });
  });

  test('lets the frontend origin through', async ({ client }) => {
    env.set('CORS_ORIGIN', 'https://app.example.com');

    const response = await client
      .post('/api/login')
      .header('origin', 'https://app.example.com')
      .json({ email: 'nobody@example.com', password: 'Wr0ng!Password' });

    response.assertStatus(401);
  });
});

test.group('identity / invite-only signup', (group) => {
  group.each.setup(async () => {
    await limiter.clear(['memory']);
    const truncate = await testUtils.db().truncate();
    return async () => {
      env.set('SIGNUP_ALLOWED_EMAILS', '');
      await truncate();
    };
  });

  test('creates an account for an invited email', async ({ client }) => {
    env.set('SIGNUP_ALLOWED_EMAILS', 'ada@example.com');

    const response = await client.post('/api/users').json(signup);

    response.assertStatus(201);
  });

  test('refuses an email that was not invited', async ({ client, assert }) => {
    env.set('SIGNUP_ALLOWED_EMAILS', '@university.edu');

    const response = await client.post('/api/users').json(signup);

    response.assertStatus(403);
    response.assertBodyContains({
      error: {
        code: 'AUTHORIZATION_ERROR',
        message: 'Signup is restricted on this deployment',
      },
    });
    assert.isNull(await User.findBy('email', 'ada@example.com'));
  });
});

test.group('identity / rate limiting', (group) => {
  group.each.setup(async () => {
    await limiter.clear(['memory']);
    return testUtils.db().truncate();
  });

  const login = (client: ApiClient, password: string) =>
    client.post('/api/login').json({ email: signup.email, password });

  test('locks an email after 5 failed logins, even for the right password', async ({
    client,
    assert,
  }) => {
    await client.post('/api/users').json(signup);
    for (let attempt = 0; attempt < 5; attempt++) {
      (await login(client, 'Wr0ng!Password')).assertStatus(401);
    }

    const response = await login(client, signup.password);

    response.assertStatus(429);
    response.assertBodyContains({ error: { code: 'RATE_LIMITED' } });
    assert.exists(response.header('retry-after'));
  });

  test('a successful login clears the failed-attempt count', async ({
    client,
  }) => {
    await client.post('/api/users').json(signup);
    for (let attempt = 0; attempt < 4; attempt++) {
      (await login(client, 'Wr0ng!Password')).assertStatus(401);
    }
    (await login(client, signup.password)).assertStatus(200);

    for (let attempt = 0; attempt < 4; attempt++) {
      (await login(client, 'Wr0ng!Password')).assertStatus(401);
    }
    (await login(client, signup.password)).assertStatus(200);
  });

  test('a locked email does not lock anyone else', async ({ client }) => {
    await client.post('/api/users').json(signup);
    await client
      .post('/api/users')
      .json({ ...signup, nickname: 'grace', email: 'grace@example.com' });
    for (let attempt = 0; attempt < 5; attempt++) {
      await login(client, 'Wr0ng!Password');
    }

    const response = await client
      .post('/api/login')
      .json({ email: 'grace@example.com', password: signup.password });

    response.assertStatus(200);
  });

  test('throttles signups from one address after 10 a minute', async ({
    client,
  }) => {
    for (let index = 0; index < 10; index++) {
      const response = await client.post('/api/users').json({
        ...signup,
        nickname: `user${index}`,
        email: `user${index}@example.com`,
      });
      response.assertStatus(201);
    }

    const response = await client
      .post('/api/users')
      .json({ ...signup, nickname: 'late', email: 'late@example.com' });

    response.assertStatus(429);
    response.assertBodyContains({ error: { code: 'RATE_LIMITED' } });
  });
});
