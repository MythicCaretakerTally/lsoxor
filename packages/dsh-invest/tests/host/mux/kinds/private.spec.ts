// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it, vi } from 'vitest';
import { canUsePrivateCredential, createPrivatePlanners } from '../../../../src/host/mux/kinds/private.ts';
import type { InvestHub } from '../../../../src/host/invest/hub/index.ts';
import type { MuxSink } from '../../../../src/host/mux/server.ts';

const sink: MuxSink = { push: () => true, status: () => {}, error: () => {} };
const request = (kind: 'orders' | 'balance', key: Record<string, unknown>) => ({
  kind, key, sessionId: 's1', sink, signal: new AbortController().signal,
});

describe('createPrivatePlanners', () => {
  it('授权后把 credentialRef 交给 Hub；订单用 journal 投递', async () => {
    const subscribe = vi.fn(async (_venue: string, _request: unknown, _sink: unknown, _topic: unknown) => ({ stop: () => {} }));
    const planners = createPrivatePlanners({
      hub: { subscribe } as unknown as InvestHub,
      workspaceOf: () => '/ws',
      authorizeCredential: () => true,
    });
    const plan = await planners.get('orders')!(request('orders', {
      venue: 'ccxt.okx', credential: 'conn-1', symbol: 'BTC/USDT',
    }) as never);
    expect(plan.identity).toContain('conn-1');
    await plan.open(sink);
    const call = subscribe.mock.calls[0]!;
    expect(call[0]).toBe('ccxt.okx');
    expect(call[1]).toMatchObject({ channel: 'orders', credentialRef: 'conn-1', series: { symbol: 'BTC/USDT' } });
    expect(call[3]).toEqual({ delivery: 'journal', maxQueue: 64, overflow: 'reset' });
  });

  it('没有会话时用页面自报的工作区授权；不问会话解析器', async () => {
    const workspaceOf = vi.fn(() => '/host/profile-cwd');
    const authorizeCredential = vi.fn(() => true);
    const planners = createPrivatePlanners({
      hub: { subscribe: async () => ({ stop: () => {} }) } as unknown as InvestHub,
      workspaceOf,
      authorizeCredential,
    });
    const plan = await planners.get('balance')!({
      kind: 'balance',
      key: { venue: 'ccxt.okx', credential: 'conn-1' },
      workspace: '/ws/from-page',
      sink,
      signal: new AbortController().signal,
    });
    expect(workspaceOf).not.toHaveBeenCalled();
    expect(authorizeCredential).toHaveBeenCalledWith('/ws/from-page', 'conn-1', 'balance', 'ccxt.okx');
    await plan.open(sink);
  });

  it('没有授权回调或授权失败都拒绝，且不碰 Hub', async () => {
    const subscribe = vi.fn();
    const denied = createPrivatePlanners({
      hub: { subscribe } as unknown as InvestHub,
      workspaceOf: () => '/ws',
      authorizeCredential: () => false,
    });
    await expect(denied.get('balance')!(request('balance', {
      venue: 'ccxt.okx', credential: 'conn-1',
    }) as never)).rejects.toMatchObject({ code: 'forbidden' });

    const closed = createPrivatePlanners({ hub: { subscribe } as unknown as InvestHub });
    await expect(closed.get('balance')!(request('balance', {
      venue: 'ccxt.okx', credential: 'conn-1',
    }) as never)).rejects.toMatchObject({ code: 'forbidden' });
    expect(subscribe).not.toHaveBeenCalled();
  });
});

describe('私有流账户归属', () => {
  const account = { id: 'card', connectionId: 'conn', executorId: 'opaque', mode: 'testnet' } as const;
  const factory = { id: 'opaque', venue: 'broker', mode: 'testnet' } as const;

  it('受管测试账户只接受本交易所、带环境前缀的连接引用', () => {
    const allowed = (ref: string, venue = 'broker') => canUsePrivateCredential([account], [factory], ref, venue);
    expect(allowed('testnet:conn')).toBe(true);
    expect(allowed('conn')).toBe(false);
    expect(allowed('testnet:conn', 'other')).toBe(false);
    expect(allowed('testnet:card')).toBe(false);
  });

  it('手工实盘账户只接受裸账户引用', () => {
    const manual = { id: 'card', executorId: 'opaque', mode: 'live' } as const;
    const factories = [{ ...factory, mode: 'live' }] as const;
    expect(canUsePrivateCredential([manual], factories, 'card', 'broker')).toBe(true);
    expect(canUsePrivateCredential([manual], factories, 'testnet:card', 'broker')).toBe(false);
  });

  it('拒绝本地模拟盘、缺失工厂或工厂模式与账户不一致的请求', () => {
    expect(canUsePrivateCredential([{ ...account, mode: 'paper' }], [{ ...factory, mode: 'paper' }], 'conn', 'broker')).toBe(false);
    expect(canUsePrivateCredential([account], [], 'testnet:conn', 'broker')).toBe(false);
    expect(canUsePrivateCredential([account], [{ ...factory, mode: 'live' }], 'testnet:conn', 'broker')).toBe(false);
  });

  it('不能把不同账户的连接、环境与交易所拼成一次授权', () => {
    const accounts = [account, { ...account, id: 'second', connectionId: 'other', executorId: 'second' }];
    const factories = [factory, { ...factory, id: 'second', venue: 'another' }];
    expect(canUsePrivateCredential(accounts, factories, 'testnet:conn', 'another')).toBe(false);
  });
});
