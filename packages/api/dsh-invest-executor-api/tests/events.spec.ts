// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { apiOf, event } from './fixtures.ts';

describe('executor 会话诊断事件', () => {
  it('按 seq 取尾页，并保留拒单原因', async () => {
    const api = apiOf([
      event(1, 'session/created', { by: 'human:lxy' }),
      event(2, 'error/raised', { code: 'venue-rejected', scope: 'executor', retryable: false, message: 'order-too-small' }),
      event(3, 'order/rejected', { clientOrderId: 'c1', status: 'rejected', instrument: 'binance:linear-usdt:BTC/USDT' }),
      event(4, 'action/result', { actionId: 'a1', status: 'rejected', data: { error: 'order-too-small' } }),
    ]);

    const page = await api.events!('exs_1', { limit: 2 });
    expect(page.asOfSeq).toBe(4);
    expect(page.events.map((entry) => entry.seq)).toEqual([3, 4]);
    expect(page.events[1]).toMatchObject({
      type: 'action/result',
      data: { status: 'rejected', data: { error: 'order-too-small' } },
    });
  });

  it('按 type 前缀过滤，并支持只回信封', async () => {
    const api = apiOf([
      event(1, 'order/ack', { clientOrderId: 'c1' }),
      event(2, 'order/filled', { clientOrderId: 'c1' }),
      event(3, 'inject/sent', { injectionId: 'inj_1' }),
    ]);

    const orders = await api.events!('exs_1', { types: ['order/*'] });
    expect(orders.events.map((entry) => entry.type)).toEqual(['order/ack', 'order/filled']);

    const envelopes = await api.events!('exs_1', { includeData: false });
    expect(envelopes.events.every((entry) => entry.data === undefined)).toBe(true);
    expect(envelopes.events[0]).toMatchObject({ seq: 1, type: 'order/ack' });
  });

  it('action/call 的 args 与秘密键永远不进诊断面', async () => {
    const api = apiOf([
      event(1, 'action/call', {
        actionId: 'a1',
        name: 'account.create',
        actor: 'human',
        admission: 'next-step',
        target: { kind: 'executor', executorId: 'live:binance:linear-usdt', accountId: 'a1' },
        args: { apiKey: 'AK-123', apiSecret: 'SK-456', nested: { password: 'p', keep: 'ok' } },
        rationale: 'Bearer abc.def',
      }),
      event(2, 'venue/call', { executorId: 'x', method: 'place', authorization: 'Bearer raw' }),
    ]);

    const page = await api.events!('exs_1');
    const call = page.events[0]!;
    expect((call.data as Record<string, unknown>)['args']).toBeUndefined();
    expect(call.data).toMatchObject({ actionId: 'a1', name: 'account.create', rationale: 'Bearer ***' });
    expect(JSON.stringify(page.events)).not.toContain('AK-123');
    expect(JSON.stringify(page.events)).not.toContain('SK-456');
    expect(JSON.stringify(page.events)).not.toContain('raw');
  });

  it('未知会话回 not-found', async () => {
    const api = apiOf([event(1, 'session/created', {})]);
    await expect(api.events!('missing')).rejects.toMatchObject({ code: 'not-found' });
  });
});

describe('executor 会话诊断事件的回溯', () => {
  it('带 type 过滤时从尾部向前翻页，能找到很久以前的错误', async () => {
    const events = Array.from({ length: 600 }, (_, i) => event(i + 1, 'inject/sent', { injectionId: `inj_${i}` }));
    events[2] = event(3, 'error/raised', { code: 'venue-rejected', message: 'order-too-small' });
    const api = apiOf(events);

    const page = await api.events!('exs_1', { types: ['error/*'], limit: 1 });
    expect(page.events).toHaveLength(1);
    expect(page.events[0]).toMatchObject({ seq: 3, type: 'error/raised' });
  });
});
