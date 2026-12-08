/**
 * venue 健康账本：最近一次成功/失败、错误截断、撤销清空。
 * @module tests/host/invest/venue-health
 */

import { describe, expect, it } from 'vitest';
import { createVenueHealth } from '../../../src/host/invest/venue-health.ts';

describe('createVenueHealth', () => {
  it('记录每个 venue 的最近成功与失败', () => {
    let now = 100;
    const health = createVenueHealth(() => now);
    health.success('fmp');
    now = 200;
    health.failure('fmp', new Error('upstream 429'));
    health.success('sse');
    expect(health.snapshot()).toEqual({
      fmp: { lastSuccess: 100, lastError: { at: 200, message: 'upstream 429' } },
      sse: { lastSuccess: 200 },
    });
  });

  it('错误信息截断到 400 字以内', () => {
    const health = createVenueHealth(() => 1);
    health.failure('fmp', new Error('x'.repeat(2_000)));
    const message = health.snapshot()['fmp']?.lastError?.message ?? '';
    expect(message.length).toBeLessThanOrEqual(401);
    expect(message.endsWith('…')).toBe(true);
  });

  it('撤销后不再保留上一个实例的错误', () => {
    const health = createVenueHealth(() => 1);
    health.failure('fmp', new Error('boom'));
    health.forget('fmp');
    expect(health.snapshot()).toEqual({});
  });
});
