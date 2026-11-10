import testUtils from '@adonisjs/core/services/test_utils';
import { test } from '@japa/runner';
import TestCase from '#modules/load_testing/models/test_case';
import OutboxEvent from '#modules/outbox/models/outbox_event';
import env from '#start/env';
import { makeValidNewTestCaseInput } from '#tests/fixtures/test_case_fixtures';
import { createUser } from '#tests/helpers/factories';

test.group('load_testing / target allowlist', (group) => {
  group.each.setup(async () => {
    const truncate = await testUtils.db().truncate();
    return async () => {
      env.set('TARGET_ALLOWED_HOSTS', '');
      await truncate();
    };
  });

  test('creates a test case whose target host is on the allowlist', async ({
    client,
  }) => {
    env.set('TARGET_ALLOWED_HOSTS', 'api.example.com');
    const user = await createUser();

    const response = await client
      .post('/api/test-cases')
      .json(makeValidNewTestCaseInput({ ownerId: user.id }))
      .loginAs(user);

    response.assertStatus(201);
  });

  test('rejects a test case whose target host is not on the allowlist', async ({
    client,
    assert,
  }) => {
    env.set('TARGET_ALLOWED_HOSTS', 'api.example.com');
    const user = await createUser();

    const response = await client
      .post('/api/test-cases')
      .json(
        makeValidNewTestCaseInput({
          ownerId: user.id,
          targetSystem: {
            baseUrl: 'https://victim.test',
            environment: 'production',
          },
        }),
      )
      .loginAs(user);

    response.assertStatus(422);
    response.assertBodyContains({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Target host "victim.test" is not allowed',
      },
    });
    assert.lengthOf(await TestCase.all(), 0);
    assert.lengthOf(await OutboxEvent.all(), 0);
  });

  test('refuses a new run once the target host leaves the allowlist', async ({
    client,
    assert,
  }) => {
    const user = await createUser();
    const created = await client
      .post('/api/test-cases')
      .json(makeValidNewTestCaseInput({ ownerId: user.id }))
      .loginAs(user);
    const { testCaseId } = created.body();

    env.set('TARGET_ALLOWED_HOSTS', 'target.example.com');
    const response = await client
      .post(`/api/test-runs/${testCaseId}`)
      .loginAs(user);

    response.assertStatus(422);
    response.assertBodyContains({
      error: { message: 'Target host "api.example.com" is not allowed' },
    });
    assert.lengthOf(await OutboxEvent.all(), 1);
  });
});
