/**
 * 新浪详情面：7×24 快讯按 `ext.stocks` 过滤到个股。
 *
 * @module tests/detail
 */

import { describe, expect, it } from 'vitest';
import type { DetailPorts } from 'dsh-invest';
import { accepts, sinaDetailFacet, targetOf } from '../src/host/detail.ts';

const NOW = Date.UTC(2026, 11, 8, 6, 0, 0);

const FEED = {
  result: {
    data: {
      feed: {
        list: [
          {
            id: 1,
            rich_text: '【精进电动：北美产线改造后已投产】公司公告称……',
            create_time: '2026-12-08 14:38:14',
            ext: { stocks: [{ market: 'cn', symbol: 'sh688280', key: '精进电动' }], docurl: 'https://finance.sina.com.cn/a.shtml' },
          },
          {
            id: 2,
            rich_text: '【不相关】海外消息',
            create_time: '2026-12-08 14:39:00',
            ext: { stocks: [{ market: 'us', symbol: 'msft', key: '微软' }] },
          },
          {
            id: 3,
            rich_text: '【没有关联】',
            create_time: '2026-12-08 14:40:00',
            ext: { stocks: [] },
          },
          {
            id: 4,
            rich_text: '【腾讯控股回购】公司公告……',
            create_time: '2026-12-08 13:00:00',
            ext: { stocks: [{ market: 'hk', symbol: '00700', key: '腾讯控股' }] },
          },
          {
            id: 5,
            rich_text: '【特斯拉交付】季度交付超预期……',
            create_time: '2026-12-08 12:00:00',
            ext: { stocks: [{ market: 'us', symbol: 'tsla', key: '特斯拉' }] },
          },
          {
            id: 6,
            rich_text: '【沪深300ETF放量】成交额居前……',
            create_time: '2026-12-08 11:00:00',
            ext: { stocks: [{ market: 'fund', symbol: '510300', key: '沪深300ETF' }] },
          },
        ],
      },
    },
  },
};

function portsOf(body: unknown): DetailPorts {
  return {
    async fetchJson() { return { status: 200, body }; },
    now: () => NOW,
    warn: () => {},
  } as unknown as DetailPorts;
}

describe('sinaDetailFacet', () => {
  it('只认 A 股 code，带前缀/后缀都行', () => {
    expect(accepts({ venue: 'tencent', ticker: '688280' })).toBe(true);
    expect(accepts({ venue: 'eastmoney.sh.stock', ticker: 'sh688280' })).toBe(true);
    expect(accepts({ venue: 'tencent', ticker: 'AAPL' })).toBe(false);
    expect(accepts({ venue: 'binance', ticker: 'BTCUSDT' })).toBe(false);
    expect(accepts({ venue: 'longbridge', ticker: 'AAPL' })).toBe(true);
    expect(accepts({ venue: 'futu.hk', ticker: '700.HK' })).toBe(true);
    expect(sinaDetailFacet().accepts({ venue: 'tencent', symbol: '688280' })).toBe(true);
  });

  it('A 股/港股/美股各归各的平面', () => {
    expect(targetOf('600519')).toEqual({ market: 'cn', value: '600519' });
    expect(targetOf('700.HK')).toEqual({ market: 'hk', value: '00700' });
    expect(targetOf('AAPL')).toEqual({ market: 'us', value: 'AAPL' });
    expect(targetOf('510300', 'etf')).toEqual({ market: 'fund', value: '510300' });
    const facet = sinaDetailFacet();
    expect(facet.planeOf!({ venue: 'tencent', symbol: '600519' })).toBe('stock:cn');
    expect(facet.planeOf!({ venue: 'longbridge', symbol: 'AAPL' })).toBe('stock:intl');
    expect(facet.planeOf!({ venue: 'eastmoney', symbol: '510300', family: 'etf' })).toBe('etf:cn');
  });

  it('ETF 资讯按 fund 关联过滤', async () => {
    const result = await sinaDetailFacet().news!({
      venue: 'eastmoney', ticker: '510300', family: 'etf', locale: 'zh', limit: 10,
    }, portsOf(FEED));
    if (!result.ok) throw new Error('应为成功');
    expect(result.data.items.map((one) => one.id)).toEqual(['6']);
  });

  it('港股/美股资讯按 market+symbol 过滤', async () => {
    const hk = await sinaDetailFacet().news!({
      venue: 'futu.hk', ticker: '700.HK', locale: 'zh', limit: 10,
    }, portsOf(FEED));
    if (!hk.ok) throw new Error('应为成功');
    expect(hk.data.items.map((one) => one.id)).toEqual(['4']);
    const us = await sinaDetailFacet().news!({
      venue: 'longbridge', ticker: 'TSLA', locale: 'zh', limit: 10,
    }, portsOf(FEED));
    if (!us.ok) throw new Error('应为成功');
    expect(us.data.items.map((one) => one.id)).toEqual(['5']);
  });

  it('按 ext.stocks 过滤，标题拆自【】并带原文链接', async () => {
    const result = await sinaDetailFacet().news!({
      venue: 'tencent', ticker: '688280', locale: 'zh', limit: 10,
    }, portsOf(FEED));
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('应为成功');
    expect(result.data.items).toHaveLength(1);
    expect(result.data.items[0]).toMatchObject({
      id: '1',
      title: '精进电动：北美产线改造后已投产',
      source: '新浪财经',
      kind: 'news',
      url: 'https://finance.sina.com.cn/a.shtml',
    });
    expect(result.data.items[0]!.summary).toContain('公司公告称');
  });

  it('没有关联条目时返回空，不是错误', async () => {
    const result = await sinaDetailFacet().news!({
      venue: 'tencent', ticker: '600519', locale: 'zh', limit: 10,
    }, portsOf(FEED));
    expect(result).toMatchObject({ ok: true });
    if (!result.ok) throw new Error('应为成功');
    expect(result.data.items).toEqual([]);
  });

  it('429 折成 rate-limited', async () => {
    const ports = {
      async fetchJson() { return { status: 429, body: {} }; },
      now: () => NOW,
      warn: () => {},
    } as unknown as DetailPorts;
    const result = await sinaDetailFacet().news!({
      venue: 'tencent', ticker: '600519', locale: 'en', limit: 10,
    }, ports);
    expect(result).toMatchObject({ ok: false, code: 'rate-limited' });
  });
});
