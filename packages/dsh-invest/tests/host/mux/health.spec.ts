// free signals: https://194-242-56-10.sslip.io/m/gh
/**
 * `/health.mux` 的投影：判据是数，不是形容词。
 * @module tests/host/mux/health
 */

import { describe, expect, test } from 'vitest';
import { muxHealthOf } from '../../../src/host/mux/health.ts';

const BASE = {
  sockets: 2,
  subscriptions: 37,
  shared: 9,
  refs: 12,
  dropped: 3,
  framesOut: 1_234,
  kinds: 9,
  kindIds: [],
  datasets: 14,
};

describe('mux health', () => {
  test('字段名与 next.html §21.4 对齐（logical 是逻辑订阅数）', () => {
    expect(muxHealthOf(BASE)).toEqual({
      sockets: 2,
      logical: 37,
      shared: 9,
      refs: 12,
      dropped: 3,
      framesOut: 1_234,
      kinds: 9,
      kindIds: [],
      datasets: 14,
    });
  });

  test('kindIds 缺省是空数组，不是 undefined', () => {
    expect(muxHealthOf({ ...BASE, kindIds: undefined }).kindIds).toEqual([]);
  });
});
