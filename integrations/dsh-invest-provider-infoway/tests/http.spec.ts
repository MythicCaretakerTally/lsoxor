// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 上游调用口:限速退避、业务码映射、串行队列与 Key 的位置。
 */

import { describe, expect, it } from 'vitest';
import { createInfowayClient } from '../src/host/http.ts';
import { portOf } from './helpers.ts';

/** 一次最小调用。 */
const CALL = {
  business: 'stock' as const,
  path: 'v2/batch_kline',
  method: 'POST' as const,
  body: { klineType: 8, klineNum: 1, codes: 'AAPL.US' },
  key: 'test-key',
  what: 'K 线',
};

describe('http client', () => {
  it('429 之后把间隔抬高到 1 秒并重试', async () => {
    const sleeps: number[] = [];
    let calls = 0;
    const port = portOf(() => {
      calls += 1;
      return calls === 1
        ? { status: 429, body: { code: 429, message: 'Too Many Requests' } }
        : { status: 200, body: { ret: 200, msg: 'success', data: { ok: true } } };
    });
    const client = createInfowayClient({
      baseIntervalMs: 0,
      sleep: async (ms) => { sleeps.push(ms); },
    });

    const data = await client.call(port, CALL);
    expect(data).toEqual({ ok: true });
    expect(port.calls).toHaveLength(2);
    // 第一次不需要等(基线 0);429 之后抬到 1 秒(等待值会因真实的毫秒流逝略小)。
    expect(sleeps).toHaveLength(1);
    expect(sleeps[0]).toBeGreaterThanOrEqual(990);
    expect(sleeps[0]).toBeLessThanOrEqual(1_000);
  });

  it('基线间隔可以是 getter:在线改设置,下一次请求就用新值', async () => {
    let base = 0;
    const sleeps: number[] = [];
    const port = portOf(() => ({ status: 200, body: { ret: 200, data: [] } }));
    const client = createInfowayClient({
      baseIntervalMs: () => base,
      sleep: async (ms) => { sleeps.push(ms); },
      now: () => 1_000,
    });
    await client.call(port, CALL);
    expect(sleeps).toEqual([]);
    base = 1_100;
    await client.call(port, CALL);
    expect(sleeps).toEqual([1_100]);
  });

  it('429 重试耗尽后是 rate-limited', async () => {
    const port = portOf(() => ({ status: 429, body: { code: 429, message: 'Too Many Requests' } }));
    const client = createInfowayClient({ baseIntervalMs: 0, maxRetries: 2, sleep: async () => {} });
    await expect(client.call(port, CALL)).rejects.toMatchObject({ code: 'rate-limited' });
    expect(port.calls).toHaveLength(3);
  });

  it('HTTP 401 → upstream-error(认证)', async () => {
    const port = portOf(() => ({ status: 401, body: { code: 401, message: 'Token invalid' } }));
    const client = createInfowayClient({ baseIntervalMs: 0 });
    const error = await client.call(port, CALL).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: 'upstream-error' });
    expect((error as Error).message).toMatch(/认证失败/);
  });

  it('业务码:508 / 513 / 514 / not exists → not-covered', async () => {
    for (const [ret, msg] of [
      [508, 'All product not exists'],
      [513, 'Timestamp limit error'],
      [514, 'No permission: INFY.IN'],
      [500, 'All product not exists'],
    ] as const) {
      const port = portOf(() => ({ status: 200, body: { ret, msg, data: null } }));
      const client = createInfowayClient({ baseIntervalMs: 0 });
      const error = await client.call(port, CALL).catch((caught: unknown) => caught);
      expect(error).toMatchObject({ code: 'not-covered' });
    }
  });

  it('Key 只进请求头,不进 URL;query 会被 URL 编码', async () => {
    const port = portOf(() => ({ status: 200, body: { ret: 200, data: [] } }));
    const client = createInfowayClient({ baseIntervalMs: 0 });
    await client.call(port, {
      business: 'common',
      path: 'basic/symbols',
      query: { type: 'STOCK_US' },
      key: 'test-key',
      what: '目录',
    });
    const call = port.calls[0]!;
    expect(call.hasKey).toBe(true);
    expect(call.keyInUrl).toBe(false);
    expect(call.query.get('type')).toBe('STOCK_US');
    expect(call.url).toBe('https://data.infoway.io/common/basic/symbols?type=STOCK_US');
  });

  it('同一个客户端串行:两次并发不会同时在飞', async () => {
    let active = 0;
    let maxActive = 0;
    const port = portOf(async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
      return { status: 200, body: { ret: 200, data: [] } };
    });
    const client = createInfowayClient({ baseIntervalMs: 0 });
    await Promise.all([
      client.call(port, CALL),
      client.call(port, CALL),
      client.call(port, CALL),
    ]);
    expect(port.calls).toHaveLength(3);
    expect(maxActive).toBe(1);
  });

  it('一次失败不会毒化队列', async () => {
    let calls = 0;
    const port = portOf(() => {
      calls += 1;
      return calls === 1
        ? { status: 500, body: { ret: 500, msg: 'boom' } }
        : { status: 200, body: { ret: 200, data: [] } };
    });
    const client = createInfowayClient({ baseIntervalMs: 0 });
    await expect(client.call(port, CALL)).rejects.toBeDefined();
    await expect(client.call(port, CALL)).resolves.toEqual([]);
  });

  it('响应不是 JSON 对象 / 缺 ret 都是 upstream-error', async () => {
    const client = createInfowayClient({ baseIntervalMs: 0 });
    await expect(client.call(portOf(() => ({ status: 200, body: 'not-json' })), CALL))
      .rejects.toMatchObject({ code: 'upstream-error' });
    await expect(client.call(portOf(() => ({ status: 200, body: { msg: 'no ret' } })), CALL))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });
});
