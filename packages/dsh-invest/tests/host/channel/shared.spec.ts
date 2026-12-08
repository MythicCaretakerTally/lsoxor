/**
 * 进程级通道租约:多次 apply 共享同一个账本,最后一个清理时才销毁。
 *
 * @module tests/host/channel/shared
 */

import { describe, expect, test } from 'vitest';
import { acquireSharedChannel } from '../../../src/host/channel/shared.ts';

describe('acquireSharedChannel', () => {
  test('两次 acquire 拿到同一个通道;引用计数归零后重建新的', () => {
    const key = Symbol('shared-test');
    const first = acquireSharedChannel(() => {}, key);
    const second = acquireSharedChannel(() => {}, key);
    expect(second.channel).toBe(first.channel);

    // release 幂等:重复调用只减一次。
    first.release();
    first.release();

    const third = acquireSharedChannel(() => {}, key);
    expect(third.channel).toBe(first.channel);

    second.release();
    third.release();

    const fourth = acquireSharedChannel(() => {}, key);
    expect(fourth.channel).not.toBe(first.channel);
    fourth.release();
  });

  test('释放到零时通道被销毁:之后 acquire 得到的是新实例', () => {
    const key = Symbol('shared-test-2');
    const lease = acquireSharedChannel(() => {}, key);
    const channel = lease.channel;
    lease.release();
    const next = acquireSharedChannel(() => {}, key);
    expect(next.channel).not.toBe(channel);
    next.release();
  });
});
