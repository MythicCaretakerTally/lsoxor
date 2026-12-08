// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 详情切面(盘口):解析、失败映射与认领规则。
 */

import { describe, expect, it } from 'vitest';
import type { DetailPorts, DetailQuery } from 'dsh-invest';
import { createInfowayDetail } from '../src/host/detail.ts';
import { createInfowayClient } from '../src/host/http.ts';
import { venueSpecOf } from '../src/shared/markets.ts';
import { quietClient, keyOptions, portOf, depthEnvelope, retEnvelope } from './helpers.ts';

/** 造一次详情读取。 */
function query(ticker = 'AAPL.US', venue = 'infoway.us'): DetailQuery {
  return { venue, ticker, locale: 'zh' };
}

/** 造一个详情切面。 */
function facetOf(id: string, extra: { readonly maxRetries?: number } = {}) {
  const spec = venueSpecOf(id);
  if (spec === undefined) throw new Error(`没有 ${id}`);
  const client = extra.maxRetries === undefined
    ? quietClient()
    : createInfowayClient({ baseIntervalMs: 0, sleep: async () => {}, maxRetries: extra.maxRetries });
  return createInfowayDetail(spec, { client, ...keyOptions() });
}

/** 把出站面拼成 DetailPorts。 */
function portsOf(fetchJson: DetailPorts['fetchJson'], now = () => 1_000): DetailPorts {
  return { fetchJson, now, warn: () => { /* 静音 */ } };
}

describe('detail: depth', () => {
  it('认领自己的 venue 与标的', () => {
    const facet = facetOf('infoway.us');
    expect(facet.accepts({ venue: 'infoway.us', symbol: 'AAPL.US' })).toBe(true);
    expect(facet.accepts({ venue: 'infoway.us', symbol: 'AAPL' })).toBe(false);
    expect(facet.accepts({ venue: 'fmp', symbol: 'AAPL.US' })).toBe(false);
  });

  it('解析买卖档:价格与数量按下标配对,最多五档', async () => {
    const port = portOf(() => depthEnvelope('AAPL.US', {
      t: 1_795_202_433_602,
      asks: [['100.1', '100.2', '100.3', '100.4', '100.5', '100.6'], ['10', '20', '30', '40', '50', '60']],
      bids: [['100.0', '99.9'], ['15', '0']],
    }));
    const result = await facetOf('infoway.us').depth!(query(), portsOf(port.fetchJson));

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.asOf).toBe(1_795_202_433_602);
    expect(result.data.timezone).toBe('America/New_York');
    expect(result.data.asks).toEqual([
      { price: 100.1, volume: 10 },
      { price: 100.2, volume: 20 },
      { price: 100.3, volume: 30 },
      { price: 100.4, volume: 40 },
      { price: 100.5, volume: 50 },
    ]);
    // 0 是合法挂单量,保留。
    expect(result.data.bids).toEqual([
      { price: 100.0, volume: 15 },
      { price: 99.9, volume: 0 },
    ]);
    expect(port.calls[0]!.url).toContain('/stock/batch_depth/AAPL.US');
    expect(port.calls[0]!.hasKey).toBe(true);
  });

  it('坏档只丢那一档,不补 0', async () => {
    const port = portOf(() => depthEnvelope('AAPL.US', {
      asks: [['1', 'x', '3'], ['10', '20', '30']],
      bids: [],
    }));
    const result = await facetOf('infoway.us').depth!(query(), portsOf(port.fetchJson));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.asks).toEqual([
      { price: 1, volume: 10 },
      { price: 3, volume: 30 },
    ]);
    expect(result.data.bids).toEqual([]);
  });

  it.each([{ s: 'AAPL.US' }, { s: 'TSLA.US', t: 1_795_202_433_602 }, { t: 1_795_202_433_602 }])(
    '缺少时间或标的不匹配时不开出可成交的盘口 %o', async entry => {
      const port = portOf(() => ({ status: 200, body: { ret: 200, data: { ...entry, a: [[100], [2]], b: [] } } }));
      const result = await facetOf('infoway.us').depth(query(), portsOf(port.fetchJson));
      expect(result).toMatchObject({ ok: false, code: 'upstream-error', retryable: true });
    },
  );

  it('缺 Key 时返回可重试失败,不抛', async () => {
    const spec = venueSpecOf('infoway.us')!;
    const facet = createInfowayDetail(spec, { client: quietClient(), ...keyOptions(null) });
    const port = portOf(() => depthEnvelope('AAPL.US'));
    const result = await facet.depth!(query(), portsOf(port.fetchJson));
    expect(result).toMatchObject({ ok: false, code: 'upstream-error', retryable: true });
    expect(!result.ok && result.message).toMatch(/INFOWAY_API_KEY/);
    expect(port.calls).toHaveLength(0);
  });

  it('508 → not-covered 且不可重试', async () => {
    const port = portOf(() => retEnvelope(508, 'All product not exists'));
    const result = await facetOf('infoway.us').depth!(query(), portsOf(port.fetchJson));
    expect(result).toMatchObject({ ok: false, code: 'not-covered', retryable: false });
  });

  it('429 → rate-limited 且可重试', async () => {
    const port = portOf(() => retEnvelope(429, 'Too Many Requests'));
    const result = await facetOf('infoway.us', { maxRetries: 0 }).depth!(query(), portsOf(port.fetchJson));
    expect(result).toMatchObject({ ok: false, code: 'rate-limited', retryable: true });
  });

  it('不认的标的是 not-covered', async () => {
    const result = await facetOf('infoway.us').depth!(query('600519.SH'), portsOf(portOf(() => depthEnvelope('600519.SH')).fetchJson));
    expect(result).toMatchObject({ ok: false, code: 'not-covered' });
  });
});
