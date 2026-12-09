import { test } from '@japa/runner';
import {
  LoadMode,
  LoadProfile,
  TimeUnit,
} from '#modules/load_testing/domain/vos/load_profile';
import { ValidationError } from '#modules/shared/domain/errors';

const constant =
  (warmupSeconds?: number, duration = 60) =>
  () =>
    LoadProfile.create(LoadMode.CONSTANT, {
      duration,
      targetRate: 100,
      timeUnit: TimeUnit.SECONDS,
      warmupSeconds,
    });

test.group('LoadProfile warmupSeconds', () => {
  test('accepts a warmup shorter than the duration', ({ expect }) => {
    expect(constant(20)().config.warmupSeconds).toBe(20);
  });

  test('is optional', ({ expect }) => {
    expect(constant(undefined)().config.warmupSeconds).toBeUndefined();
  });

  test('rejects a warmup as long as the run', ({ expect }) => {
    expect(constant(60)).toThrow(ValidationError);
  });

  test('rejects a warmup on a non-CONSTANT profile', ({ expect }) => {
    expect(() =>
      LoadProfile.create(LoadMode.RAMP, {
        initialRate: 0,
        timeUnit: TimeUnit.SECONDS,
        stages: [{ target: 10, duration: 30 }],
        warmupSeconds: 5,
      } as never),
    ).toThrow(ValidationError);
  });
});
