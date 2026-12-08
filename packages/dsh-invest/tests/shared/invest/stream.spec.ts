// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/**
 * topic 键的归一化。
 *
 * 键是「两个页面订阅同一个标的」能否复用的唯一判据；`session` 缺省与显式
 * `regular` 必须是同一个键（Router/feed 都按 `?? 'regular'` 归一）。
 *
 * @module tests/shared/invest/stream
 */

import { describe, expect, it } from 'vitest';
import { streamTopicKey } from '../../../src/shared/invest/stream.ts';

const request = {
  series: { venue: 'binance', family: 'spot' as const, symbol: 'BTCUSDT', timeframe: '1m' as const },
  channel: 'bars' as const,
};

describe('streamTopicKey', () => {
  it('缺省 session 与显式 regular 是同一个 key', () => {
    expect(streamTopicKey(request)).toBe(streamTopicKey({ ...request, session: 'regular' }));
  });

  it('extended 与 regular 仍是两个 topic（不同上游/不同数据）', () => {
    expect(streamTopicKey({ ...request, session: 'extended' }))
      .not.toBe(streamTopicKey({ ...request, session: 'regular' }));
  });

  it('工作区与市场身份仍然进键', () => {
    expect(streamTopicKey({ ...request, workspace: 'a' }))
      .not.toBe(streamTopicKey({ ...request, workspace: 'b' }));
  });

  it('私有通道的 credentialRef 进键；公共通道忽略它', () => {
    const privateA = { ...request, channel: 'balance' as const, credentialRef: 'conn-a' };
    const privateB = { ...request, channel: 'balance' as const, credentialRef: 'conn-b' };
    expect(streamTopicKey(privateA)).not.toBe(streamTopicKey(privateB));
    expect(streamTopicKey({ ...request, credentialRef: 'conn-a' }))
      .toBe(streamTopicKey({ ...request, credentialRef: 'conn-b' }));
  });
});
