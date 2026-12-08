// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 历史切面:一页的契约(尾页、窗口、时间戳换算)、空页与错误映射。
 *
 * 时间戳都用固定日期,不依赖 `Date.now()`。
 */

import { describe, expect, it } from 'vitest';
import type { HistoryQuery, MarketFamily, Resolution } from 'dsh-invest';
import { createInfowayHistory } from '../src/host/history.ts';
import { InfowayError } from '../src/host/errors.ts';
import { quietClient, keyOptions, portOf, klineEnvelope, emptyKlineEnvelope, retEnvelope } from './helpers.ts';
import { venueSpecOf } from '../src/shared/markets.ts';

/** 造一次读取。 */
function query(
  symbol: string,
  timeframe: string,
  extra: {
    readonly from?: number;
    readonly to?: number;
    readonly limit?: number;
    readonly adjust?: 'none' | 'qfq' | 'hfq';
    readonly family?: MarketFamily;
    readonly venue?: string;
  } = {},
): HistoryQuery {
  return {
    series: {
      venue: extra.venue ?? 'infoway.us',
      family: extra.family ?? 'stock',
      symbol,
      timeframe: timeframe as Resolution,
      ...(extra.adjust === undefined ? {} : { adjust: extra.adjust }),
    },
    ...(extra.from === undefined ? {} : { from: extra.from }),
    ...(extra.to === undefined ? {} : { to: extra.to }),
    ...(extra.limit === undefined ? {} : { limit: extra.limit }),
  };
}

/** 造一个 venue 的历史切面(不等待的客户端 + 环境里的测试 Key)。 */
function facetOf(id: string) {
  const spec = venueSpecOf(id);
  if (spec === undefined) throw new Error(`没有 ${id}`);
  return createInfowayHistory(spec, { client: quietClient(), ...keyOptions() });
}

describe('history:一页的契约', () => {
  it('宽窗口 + limit=3 时返回最后 3 根,并带上游真上限与 Key 头', async () => {
    const rows = [
      // 上游是 05:00Z(纽约当地零点);契约要 00:00 UTC。
      { t: '2026-11-16T05:00:00Z', close: 11 },
      { t: '2026-11-17T05:00:00Z', close: 12 },
      { t: '2026-11-18T05:00:00Z', close: 13 },
      { t: '2026-11-19T05:00:00Z', close: 14 },
      { t: '2026-11-20T05:00:00Z', close: 15 },
    ].map(({ t, close }) => ({
      t: String(Math.floor(Date.parse(t) / 1000)),
      o: '10',
      h: String(close),
      l: '9',
      c: String(close),
      v: '100',
      vw: '1000',
    }));
    const port = portOf(() => klineEnvelope('AAPL.US', rows));
    const bars = await facetOf('infoway.us').fetch(
      query('AAPL.US', '1d', {
        from: Date.parse('2026-11-01T00:00:00Z'),
        to: Date.parse('2026-11-21T00:00:00Z'),
        limit: 3,
      }),
      port,
    );

    expect(bars.bars.map((bar) => new Date(bar.eventTime).toISOString())).toEqual([
      '2026-11-18T00:00:00.000Z',
      '2026-11-19T00:00:00.000Z',
      '2026-11-20T00:00:00.000Z',
    ]);
    expect(bars.bars.map((bar) => bar.close)).toEqual([13, 14, 15]);

    const call = port.calls[0]!;
    expect(call.method).toBe('POST');
    expect(call.url).toContain('/stock/v2/batch_kline');
    expect(call.hasKey).toBe(true);
    // Key 只许在请求头。
    expect(call.keyInUrl).toBe(false);
    expect(call.body).toEqual({
      klineType: 8,
      klineNum: 3,
      codes: 'AAPL.US',
      timestamp: Math.floor(Date.parse('2026-11-21T00:00:00Z') / 1000),
    });
  });

  it('日线时间戳:美股按纽约日界换成 UTC 零点', async () => {
    const port = portOf(() => klineEnvelope('AAPL.US', [
      { t: String(Date.parse('2026-11-20T05:00:00Z') / 1000), o: '1', h: '1', l: '1', c: '1' },
    ]));
    const bars = await facetOf('infoway.us').fetch(
      query('AAPL.US', '1d', { from: Date.parse('2026-11-01T00:00:00Z'), to: Date.parse('2026-12-01T00:00:00Z') }),
      port,
    );
    expect(bars.bars[0]!.eventTime).toBe(Date.parse('2026-11-20T00:00:00Z'));
  });

  it('日线时间戳:A 股按上海日界换成 UTC 零点(不早一天)', async () => {
    const port = portOf(() => klineEnvelope('600519.SH', [
      // 2026-11-19T16:00Z = 上海 11-20 00:00
      { t: String(Date.parse('2026-11-19T16:00:00Z') / 1000), o: '1', h: '1', l: '1', c: '1' },
    ]));
    const bars = await facetOf('infoway.cn').fetch(
      query('600519.SH', '1d', {
        venue: 'infoway.cn',
        from: Date.parse('2026-11-01T00:00:00Z'),
        to: Date.parse('2026-12-01T00:00:00Z'),
      }),
      port,
    );
    expect(bars.bars[0]!.eventTime).toBe(Date.parse('2026-11-20T00:00:00Z'));
  });

  it('周线:当地周一零点换成周一 00:00 UTC', async () => {
    const port = portOf(() => klineEnvelope('600519.SH', [
      { t: String(Date.parse('2026-11-15T16:00:00Z') / 1000), o: '1', h: '1', l: '1', c: '1' },
    ]));
    const bars = await facetOf('infoway.cn').fetch(
      query('600519.SH', '1w', {
        venue: 'infoway.cn',
        from: Date.parse('2026-11-01T00:00:00Z'),
        to: Date.parse('2026-12-01T00:00:00Z'),
      }),
      port,
    );
    expect(bars.bars[0]!.eventTime).toBe(Date.parse('2026-11-16T00:00:00Z'));
    expect(port.calls[0]!.body?.['klineType']).toBe(9);
  });

  it('月线:当地 1 日零点换成当月 1 日 00:00 UTC', async () => {
    const port = portOf(() => klineEnvelope('600519.SH', [
      { t: String(Date.parse('2026-10-31T16:00:00Z') / 1000), o: '1', h: '1', l: '1', c: '1' },
    ]));
    const bars = await facetOf('infoway.cn').fetch(
      query('600519.SH', '1M', {
        venue: 'infoway.cn',
        from: Date.parse('2026-01-01T00:00:00Z'),
        to: Date.parse('2026-12-01T00:00:00Z'),
      }),
      port,
    );
    expect(bars.bars[0]!.eventTime).toBe(Date.parse('2026-11-01T00:00:00Z'));
    expect(port.calls[0]!.body?.['klineType']).toBe(10);
  });

  it('分钟线:时间戳原样(绝对时刻),不受日界换算影响', async () => {
    const t = Date.parse('2026-11-20T14:30:00Z') / 1000;
    const port = portOf(() => klineEnvelope('AAPL.US', [
      { t: String(t), o: '1', h: '1', l: '1', c: '1' },
    ]));
    const bars = await facetOf('infoway.us').fetch(
      query('AAPL.US', '4h', {
        from: Date.parse('2026-11-20T00:00:00Z'),
        to: Date.parse('2026-11-21T00:00:00Z'),
      }),
      port,
    );
    expect(bars.bars[0]!.eventTime).toBe(t * 1000);
    expect(port.calls[0]!.body?.['klineType']).toBe(7);
  });

  it('两页 tiling:第二页紧邻 to,与第一页不重叠', async () => {
    const rows = [16, 17, 18, 19, 20].map((day) => ({
      t: String(Date.parse(`2026-11-${String(day).padStart(2, '0')}T05:00:00Z`) / 1000),
      o: '1',
      h: '1',
      l: '1',
      c: String(day),
    }));
    const facet = facetOf('infoway.us');
    const all = (() => {
      const port = portOf(() => klineEnvelope('AAPL.US', rows));
      return port;
    })();

    const first = await facet.fetch(
      query('AAPL.US', '1d', { to: Date.parse('2026-11-21T00:00:00Z'), limit: 4, from: 0 }),
      all,
    );
    expect(first.bars).toHaveLength(4);
    const second = await facet.fetch(
      query('AAPL.US', '1d', {
        to: first.bars[0]!.eventTime - 1,
        limit: 4,
        from: 0,
      }),
      all,
    );
    expect(second.bars.length).toBeGreaterThan(0);
    expect(second.bars.at(-1)!.eventTime).toBeLessThan(first.bars[0]!.eventTime);
    const overlap = new Set(first.bars.map((bar) => bar.eventTime));
    for (const bar of second.bars) expect(overlap.has(bar.eventTime)).toBe(false);
    // 第二次请求的 timestamp 是「第一页最旧一根 - 1」。
    expect(all.calls[1]!.body?.['timestamp']).toBe(
      Math.floor((first.bars[0]!.eventTime - 1) / 1000),
    );
  });

  it('空页是合法页:返回空数组,不抛', async () => {
    const port = portOf(() => emptyKlineEnvelope('AAPL.US'));
    const bars = await facetOf('infoway.us').fetch(
      query('AAPL.US', '1d', { from: 0, to: Date.parse('2026-11-21T00:00:00Z') }),
      port,
    );
    expect(bars).toEqual({ bars: [] });
  });

  it('重复时间戳在 slice 之前去重,留最后一条', async () => {
    const t = String(Date.parse('2026-11-20T05:00:00Z') / 1000);
    const port = portOf(() => klineEnvelope('AAPL.US', [
      { t, o: '1', h: '1', l: '1', c: '100' },
      { t, o: '1', h: '1', l: '1', c: '200' },
    ]));
    const bars = await facetOf('infoway.us').fetch(
      query('AAPL.US', '1d', { from: 0, to: Date.parse('2026-11-21T00:00:00Z'), limit: 10 }),
      port,
    );
    expect(bars.bars).toHaveLength(1);
    expect(bars.bars[0]!.close).toBe(200);
  });

  it('成交额走 amount,成交量 0 保留为 0,缺失留 undefined', async () => {
    const t = String(Date.parse('2026-11-20T05:00:00Z') / 1000);
    const port = portOf(() => klineEnvelope('AAPL.US', [{
      t, o: '10', h: '11', l: '9', c: '10.5', v: '0', vw: '12345.6',
    }]));
    const bars = await facetOf('infoway.us').fetch(
      query('AAPL.US', '1d', { from: 0, to: Date.parse('2026-11-21T00:00:00Z') }),
      port,
    );
    expect(bars.bars[0]!.volume).toBe(0);
    expect(bars.bars[0]!.amount).toBe(12345.6);

    const noVolume = portOf(() => klineEnvelope('AAPL.US', [{
      t, o: '10', h: '11', l: '9', c: '10.5',
    }]));
    const second = await facetOf('infoway.us').fetch(
      query('AAPL.US', '1d', { from: 0, to: Date.parse('2026-11-21T00:00:00Z') }),
      noVolume,
    );
    expect(second.bars[0]!.volume).toBeUndefined();
    expect(second.bars[0]!.amount).toBeUndefined();
  });

  it('limit 夹到上游真实上限 500', async () => {
    const port = portOf(() => emptyKlineEnvelope('AAPL.US'));
    await facetOf('infoway.us').fetch(
      query('AAPL.US', '1d', { from: 0, to: Date.parse('2026-11-21T00:00:00Z'), limit: 9000 }),
      port,
    );
    expect(port.calls[0]!.body?.['klineNum']).toBe(500);
  });

  it('窗口起点晚于终点是 bad-args(核心会提前挡,但直接调用仍要能说清)', async () => {
    const facet = facetOf('infoway.us');
    await expect(facet.fetch(
      query('AAPL.US', '1d', { from: 100, to: 1 }),
      portOf(() => emptyKlineEnvelope('AAPL.US')),
    )).rejects.toMatchObject({ code: 'bad-args' });
  });
});

describe('history:错误与凭据', () => {
  it('不认的标的 / 周期 / 复权方式都是 not-covered,不发请求', async () => {
    const facet = facetOf('infoway.us');
    const port = portOf(() => emptyKlineEnvelope('AAPL.US'));

    await expect(facet.fetch(query('AAPL', '1d', { from: 0, to: 1 }), port))
      .rejects.toMatchObject({ code: 'not-covered' });
    await expect(facet.fetch(query('AAPL.US', '6h', { from: 0, to: 1 }), port))
      .rejects.toMatchObject({ code: 'not-covered' });
    await expect(facet.fetch(query('AAPL.US', '1d', { from: 0, to: 1, adjust: 'qfq' }), port))
      .rejects.toMatchObject({ code: 'not-covered' });
    expect(port.calls).toHaveLength(0);
  });

  it('缺 Key 时给一条可操作的说明,不去打上游', async () => {
    const spec = venueSpecOf('infoway.us')!;
    const facet = createInfowayHistory(spec, { client: quietClient(), ...keyOptions(null) });
    const port = portOf(() => emptyKlineEnvelope('AAPL.US'));
    await expect(facet.fetch(query('AAPL.US', '1d', { from: 0, to: 1 }), port))
      .rejects.toThrow(/INFOWAY_API_KEY/);
    expect(port.calls).toHaveLength(0);
  });

  it('q.credentials 优先于环境', async () => {
    const spec = venueSpecOf('infoway.us')!;
    const facet = createInfowayHistory(spec, { client: quietClient(), ...keyOptions('env-key') });
    const port = portOf(() => emptyKlineEnvelope('AAPL.US'));
    const q = query('AAPL.US', '1d', { from: 0, to: 1 });
    await facet.fetch({ ...q, credentials: { INFOWAY_API_KEY: 'workspace-key' } }, port);
    // 值不进用例断言的手里 —— 只看「发了请求」。
    expect(port.calls).toHaveLength(1);
  });

  it('业务码映射:508 / 513 / 514 都是 not-covered 且带原因', async () => {
    const facet = facetOf('infoway.us');
    const cases: Array<[number, string, RegExp]> = [
      [508, 'All product not exists', /not exists/],
      [513, 'Timestamp limit error', /套餐的历史范围/],
      [514, 'No permission:AAPL.US', /套餐的权限/],
    ];
    for (const [ret, msg, pattern] of cases) {
      const error = await facet.fetch(
        query('AAPL.US', '1d', { from: 0, to: Date.parse('2026-11-21T00:00:00Z') }),
        portOf(() => retEnvelope(ret, msg)),
      ).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(InfowayError);
      expect((error as InfowayError).code).toBe('not-covered');
      expect((error as InfowayError).message).toMatch(pattern);
    }
  });

  it('429 重试后仍失败 → rate-limited', async () => {
    const spec = venueSpecOf('infoway.us')!;
    const facet = createInfowayHistory(spec, {
      client: quietClient(),
      ...keyOptions(),
    });
    const port = portOf(() => retEnvelope(429, 'Too Many Requests'));
    const error = await facet.fetch(
      query('AAPL.US', '1d', { from: 0, to: Date.parse('2026-11-21T00:00:00Z') }),
      port,
    ).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(InfowayError);
    expect((error as InfowayError).code).toBe('rate-limited');
    // quietClient 的 maxRetries 是默认的 3 → 一共 4 次尝试。
    expect(port.calls).toHaveLength(4);
  });
});
