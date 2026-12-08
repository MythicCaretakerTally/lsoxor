// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/// <reference types="node" />
import { describe, expect, it } from 'vitest';
import type { EgressPort } from 'dsh-invest';
import {
  DatasetError,
  alternativeMeDatasets,
  fngUrl,
  paramsOf,
  parseFng,
} from '../src/host/datasets.ts';
import type { FearGreedPayload } from '../src/shared/datasets.ts';

/** 真实响应（2026-11-28 抓取，`limit=3`；`data` 倒序、值全是字符串）。 */
const FNG = {
  name: 'Fear and Greed Index',
  data: [
    {
      value: '10',
      value_classification: 'Extreme Fear',
      timestamp: '1795824000',
      time_until_update: '70310',
    },
    { value: '12', value_classification: 'Extreme Fear', timestamp: '1795737600' },
    { value: '11', value_classification: 'Extreme Fear', timestamp: '1795651200' },
  ],
  metadata: { error: null },
};

function port(handler: (url: string) => { status?: number; body: unknown }): {
  port: EgressPort;
  calls: Array<{ url: string; headers?: Readonly<Record<string, string>> }>;
} {
  const calls: Array<{ url: string; headers?: Readonly<Record<string, string>> }> = [];
  return {
    calls,
    port: {
      async fetchJson(url: string, init?: { headers?: Readonly<Record<string, string>> }) {
        calls.push({ url, ...(init?.headers === undefined ? {} : { headers: init.headers }) });
        const { status = 200, body } = handler(url);
        return { status, body };
      },
    },
  };
}

const signal = new AbortController().signal;

describe('paramsOf', () => {
  it('缺省 limit=30；1 与 1000 是边界内', () => {
    expect(paramsOf({})).toEqual({ limit: 30 });
    expect(paramsOf({ limit: 1 })).toEqual({ limit: 1 });
    expect(paramsOf({ limit: 1000 })).toEqual({ limit: 1000 });
  });

  it('非整数 / 越界 / 字符串 / null → bad-args', () => {
    for (const params of [
      { limit: 0 },
      { limit: 1001 },
      { limit: 1.5 },
      { limit: -1 },
      { limit: '30' },
      { limit: null },
    ]) {
      expect(() => paramsOf(params)).toThrow(DatasetError);
    }
  });
});

describe('fngUrl', () => {
  it('指向 /fng/ 并带上 limit', () => {
    const url = new URL(fngUrl({ limit: 30 }));
    expect(url.origin).toBe('https://api.alternative.me');
    expect(url.pathname).toBe('/fng/');
    expect(url.searchParams.get('limit')).toBe('30');
  });
});

describe('parseFng', () => {
  it('倒序转升序：秒级时间戳按 UTC 取日、value 折成 number、分类保留原文', () => {
    const payload = parseFng(FNG, 30)!;
    expect(payload.points).toEqual([
      { date: '2026-11-26', value: 11, classification: 'Extreme Fear' },
      { date: '2026-11-27', value: 12, classification: 'Extreme Fear' },
      { date: '2026-11-28', value: 10, classification: 'Extreme Fear' },
    ]);
    expect(payload.latest).toEqual({ date: '2026-11-28', value: 10, classification: 'Extreme Fear' });
    // 最新一行独有的刷新倒计时不属于历史事实。
    expect(payload.latest).not.toHaveProperty('time_until_update');
  });

  it('按 UTC 取日：UTC 20:00 的点不会因为本机 +08 时区算到第二天', () => {
    // 2026-11-27T20:00:00Z（在 Asia/Shanghai 是 11-28 04:00）。
    const body = {
      data: [{ value: '50', value_classification: 'Neutral', timestamp: '1795809600' }],
      metadata: { error: null },
    };
    expect(parseFng(body, 30)!.latest).toEqual({
      date: '2026-11-27',
      value: 50,
      classification: 'Neutral',
    });
  });

  it('limit 只留最新的几个点，latest 跟着走', () => {
    const payload = parseFng(FNG, 2)!;
    expect(payload.points.map((one) => one.date)).toEqual(['2026-11-27', '2026-11-28']);
    expect(payload.latest?.value).toBe(10);
  });

  it('data: [] 是合法空：只有 points，没有 latest', () => {
    const payload = parseFng({ name: 'Fear and Greed Index', data: [], metadata: { error: null } }, 30)!;
    expect(payload).toEqual({ points: [] });
    expect('latest' in payload).toBe(false);
  });

  it('坏形状 / metadata.error → undefined', () => {
    for (const body of [
      null,
      'nope',
      {},
      { data: {} },
      { data: [{ foo: 1 }] },
      { data: [{ value: '101', value_classification: 'X', timestamp: '1795824000' }] },
      { data: [{ value: '10', value_classification: 'Extreme Fear', timestamp: 'not-a-second' }] },
      { data: [{ value: '10', timestamp: '1795824000' }] },
      { data: [], metadata: { error: 'rate limited' } },
    ]) {
      expect(parseFng(body, 30)).toBeUndefined();
    }
  });
});

describe('read', () => {
  const dataset = (handler: (url: string) => { status?: number; body: unknown }) => {
    const { port: egress, calls } = port(handler);
    const fearGreed = alternativeMeDatasets()[0]!;
    return { fearGreed, egress, calls };
  };

  it('200 → 载荷；请求带 UA 与 limit', async () => {
    const { fearGreed, egress, calls } = dataset(() => ({ body: FNG }));
    const payload = await fearGreed.read({
      params: { limit: 3 },
      port: egress,
      signal,
    }) as FearGreedPayload;
    expect(payload.points).toHaveLength(3);
    expect(payload.latest).toMatchObject({ date: '2026-11-28', value: 10, classification: 'Extreme Fear' });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.headers?.['user-agent']).toContain('dsh-invest-provider-alternative-me');
    const url = new URL(calls[0]!.url);
    expect(url.pathname).toBe('/fng/');
    expect(url.searchParams.get('limit')).toBe('3');
  });

  it('空数据 → points: []，不是错误', async () => {
    const { fearGreed, egress } = dataset(() => ({ body: { data: [], metadata: { error: null } } }));
    const payload = await fearGreed.read({ params: {}, port: egress, signal }) as FearGreedPayload;
    expect(payload).toEqual({ points: [] });
  });

  it('429 → rate-limited；5xx / 坏形状 → upstream-error', async () => {
    for (const [status, body, code] of [
      [429, null, 'rate-limited'],
      [500, null, 'upstream-error'],
      [503, null, 'upstream-error'],
      [200, { data: 'nope' }, 'upstream-error'],
      [200, { data: [{ foo: 1 }] }, 'upstream-error'],
      [200, 'nope', 'upstream-error'],
    ] as const) {
      const { fearGreed, egress } = dataset(() => ({ status, body }));
      await expect(fearGreed.read({ params: {}, port: egress, signal }))
        .rejects.toMatchObject({ code });
    }
  });

  it('参数错在出站前折成 bad-args', async () => {
    const { fearGreed, egress, calls } = dataset(() => ({ body: FNG }));
    await expect(fearGreed.read({ params: { limit: 0 }, port: egress, signal }))
      .rejects.toMatchObject({ code: 'bad-args' });
    expect(calls).toHaveLength(0);
  });

  it('出站抛错折成 upstream-error', async () => {
    const fearGreed = alternativeMeDatasets({
      fetch: async () => { throw new Error('ECONNRESET'); },
    })[0]!;
    await expect(fearGreed.read({ params: {}, port: port(() => ({ body: [] })).port, signal }))
      .rejects.toMatchObject({ code: 'upstream-error' });
  });
});
