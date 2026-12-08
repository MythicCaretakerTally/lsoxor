/**
 * 详情的候选重排：手动指定排他，冷却中不退回其余候选。
 *
 * @module tests/host/invest/detail-order
 */

import { describe, expect, it } from 'vitest';
import { orderDetailProviders, type DetailSelection } from '../../../src/host/detail/selection.ts';
import type { DetailProvider } from '../../../src/shared/detail.ts';

/** 一个只有 id 的候选。 */
function provider(id: string): DetailProvider {
  return { id } as unknown as DetailProvider;
}

/** 一个只会被问到 order/pinned 的选择器。 */
function selectionOf(order: readonly string[], pinned?: string): DetailSelection {
  return {
    order: () => [...order],
    ...(pinned === undefined ? {} : { pinned: () => pinned }),
    record: () => {},
    setIncumbent: () => {},
  };
}

describe('orderDetailProviders 与手动指定', () => {
  it('没有 pin 时按 order 重排，未返回的补在后面', () => {
    const ordered = orderDetailProviders(
      'news',
      undefined,
      [provider('a'), provider('b')],
      selectionOf(['b']),
      { topic: 't' },
    );
    expect(ordered.map((one) => one.id)).toEqual(['b', 'a']);
  });

  it('pin 生效时只给 pin 的候选', () => {
    const ordered = orderDetailProviders(
      'news',
      undefined,
      [provider('a'), provider('b')],
      selectionOf(['b'], 'b'),
      { topic: 't' },
    );
    expect(ordered.map((one) => one.id)).toEqual(['b']);
  });

  it('pin 的源冷却中（order 为空）时返回空，不退回其余候选', () => {
    const ordered = orderDetailProviders(
      'news',
      undefined,
      [provider('a'), provider('b')],
      selectionOf([], 'b'),
      { topic: 't' },
    );
    expect(ordered).toEqual([]);
  });
});
