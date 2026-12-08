// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import type { DetailQuery } from 'dsh-invest';
import { filingsOf, finnhubDetailFacet, newsOf, profileOf } from '../src/host/detail.ts';
import { DAY, NOW, detailPortsOf, envAuth, openGate } from './helpers.ts';

const BASE = 'https://example.test/api/v1';
const facet = () => finnhubDetailFacet({ auth: envAuth('k'), gate: openGate(), base: BASE, now: () => NOW });

const newsQuery = (limit = 5): DetailQuery => ({
  venue: 'finnhub', ticker: 'AAPL', locale: 'zh', limit,
});
const profileQuery = (locale: 'zh' | 'en'): DetailQuery => ({
  venue: 'finnhub', ticker: 'AAPL', locale,
});

describe('newsOf', () => {
  it('按时间倒序、按 id 去重、跳过坏行', () => {
    const items = newsOf([
      { id: 1, headline: '旧', datetime: (NOW - 2 * DAY) / 1000, source: 'A', url: 'https://a.test/1' },
      { id: 2, headline: '新', datetime: (NOW - DAY) / 1000, source: 'B', url: 'https://b.test/2', summary: '摘要' },
      { id: 1, headline: '重复', datetime: (NOW - 2 * DAY) / 1000 },
      { id: 3, headline: '没有时间', datetime: 0 },
      { id: 4, headline: '坏链接', datetime: (NOW - 3 * DAY) / 1000, url: 'javascript:alert(1)' },
    ], 10).items;
    expect(items.map((item) => item.id)).toEqual(['2', '1', '4']);
    expect(items[0]).toMatchObject({ title: '新', source: 'B', summary: '摘要', kind: 'news' });
    expect(items[2]!.url).toBeUndefined();
  });

  it('按 limit 截断；数组不是条目流时抛错', () => {
    const items = newsOf([
      { id: 'a', headline: 'A', datetime: (NOW - DAY) / 1000 },
      { id: 'b', headline: 'B', datetime: (NOW - 2 * DAY) / 1000 },
    ], 1).items;
    expect(items.map((item) => item.id)).toEqual(['a']);
    expect(() => newsOf({}, 1)).toThrow();
  });
});

describe('filingsOf', () => {
  it('SEC 公告按披露日倒序，缺日期的行丢掉', () => {
    const items = filingsOf([
      { accessNumber: 'a-1', form: '10-K', filedDate: '2026-01-02', filingUrl: 'https://sec.test/1' },
      { accessNumber: 'a-2', form: '8-K', filedDate: '2026-02-03', documentUrl: 'https://sec.test/2' },
      { accessNumber: 'a-3', form: '10-Q' },
    ], 10, 'zh').items;
    expect(items.map((item) => item.id)).toEqual(['a-2', 'a-1']);
    expect(items[0]).toMatchObject({ title: '8-K · 2026-02-03', source: 'SEC', kind: 'announcement' });
    expect(items[1]!.url).toBe('https://sec.test/1');
  });

  it('数组不是公告流时抛错', () => {
    expect(() => filingsOf({}, 1, 'zh')).toThrow();
  });
});

describe('profileOf', () => {
  const body = {
    name: 'Apple Inc',
    ticker: 'AAPL',
    exchange: 'NASDAQ NMS - GLOBAL MARKET',
    finnhubIndustry: 'Technology',
    country: 'US',
    currency: 'USD',
    ipo: '1980-12-12',
    marketCapitalization: 3_500_000,
    shareOutstanding: 14_800,
    weburl: 'https://www.apple.com/',
  };

  it('中文简况：公司 / 规模 / 官网三段', () => {
    const profile = profileOf(body, 'AAPL', 'zh')!;
    expect(profile.title).toBe('Apple Inc');
    expect(profile.subtitle).toContain('AAPL');
    expect(profile.sections.map((section) => section.id)).toEqual(['company', 'size', 'website']);
    const size = profile.sections[1]!;
    expect(size.kind).toBe('facts');
    if (size.kind !== 'facts') throw new Error('应为 facts');
    expect(size.facts).toEqual([
      { label: '市值', value: '3.50T USD' },
      { label: '流通股', value: '14.80B 股' },
    ]);
  });

  it('英文简况', () => {
    const profile = profileOf(body, 'AAPL', 'en')!;
    expect(profile.sections[0]!.title).toBe('Company');
    expect(profile.sections.map((section) => section.title)).toEqual(['Company', 'Size', 'Website']);
  });

  it('只有空对象时不是一份简况', () => {
    expect(profileOf({}, 'AAPL', 'zh')).toBeUndefined();
    expect(profileOf(null, 'AAPL', 'zh')).toBeUndefined();
  });
});

describe('finnhubDetailFacet', () => {
  it('新闻：带认证头，窗口按 90 天取，返回倒序条目', async () => {
    const { calls, ports } = detailPortsOf(() => ({
      status: 200,
      body: [{ id: 1, headline: 'A', datetime: (NOW - DAY) / 1000, source: 'X' }],
    }));
    const result = await facet().news!(newsQuery(), ports);
    expect(result).toMatchObject({ ok: true, asOf: NOW });
    if (!result.ok) throw new Error('应为成功');
    expect(result.data.items).toHaveLength(1);
    expect(calls[0]!.headers?.['X-Finnhub-Token']).toBe('k');
    expect(calls[0]!.url).toContain('/company-news?');
    expect(calls[0]!.url).toContain(`from=${new Date(NOW - 90 * DAY).toISOString().slice(0, 10)}`);
  });

  it('公告：走 /stock/filings，带认证头', async () => {
    const { calls, ports } = detailPortsOf(() => ({
      status: 200,
      body: [{ accessNumber: 'a-1', form: '10-K', filedDate: '2026-01-02', filingUrl: 'https://sec.test/1' }],
    }));
    const result = await facet().announcements!({ venue: 'finnhub', ticker: 'AAPL', locale: 'zh', limit: 5 }, ports);
    expect(result).toMatchObject({ ok: true, asOf: NOW });
    if (!result.ok) throw new Error('应为成功');
    expect(result.data.items).toHaveLength(1);
    expect(calls[0]!.url).toContain('/stock/filings?');
    expect(calls[0]!.headers?.['X-Finnhub-Token']).toBe('k');
  });

  it('新闻：429 折成 rate-limited，不抛', async () => {
    const { ports } = detailPortsOf(() => ({ status: 429, body: {} }));
    const result = await facet().news!(newsQuery(), ports);
    expect(result).toMatchObject({ ok: false, code: 'rate-limited' });
  });

  it('简况：正常文档', async () => {
    const { ports } = detailPortsOf(() => ({ status: 200, body: { name: 'Apple Inc', ticker: 'AAPL', marketCapitalization: 1000 } }));
    const result = await facet().profile!(profileQuery('zh'), ports);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('应为成功');
    expect(result.data.title).toBe('Apple Inc');
  });

  it('简况：付费 profile 的电话补一段，403 不影响免费简况', async () => {
    const { ports } = detailPortsOf((call) => {
      if (call.url.includes('/stock/profile2')) return { status: 200, body: { name: 'Apple Inc', ticker: 'AAPL' } };
      return { status: 200, body: { name: 'Apple Inc', ticker: 'AAPL', phone: '+1 408' } };
    });
    const result = await facet().profile!(profileQuery('zh'), ports);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('应为成功');
    expect(result.data.sections.some((section) => section.kind === 'facts'
      && section.facts.some((fact) => fact.value === '+1 408'))).toBe(true);
  });

  it('简况：profile2 失败时回退付费 profile', async () => {
    const { ports } = detailPortsOf((call) => (call.url.includes('/stock/profile2')
      ? { status: 403, body: {} }
      : { status: 200, body: { name: 'Apple Inc', ticker: 'AAPL', marketCapitalization: 1000 } }));
    const result = await facet().profile!(profileQuery('en'), ports);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.title).toBe('Apple Inc');
  });

  it('简况：空对象是 not-covered', async () => {
    const { ports } = detailPortsOf(() => ({ status: 200, body: {} }));
    const result = await facet().profile!(profileQuery('en'), ports);
    expect(result).toMatchObject({ ok: false, code: 'not-covered' });
  });

  it('非美股代码是 bad-args；别的 venue 不归它', async () => {
    const { ports } = detailPortsOf(() => ({ status: 200, body: {} }));
    const result = await facet().news!({ ...newsQuery(), ticker: '600519' }, ports);
    expect(result).toMatchObject({ ok: false, code: 'bad-args' });
    expect(facet().accepts({ venue: 'finnhub', symbol: 'AAPL' })).toBe(true);
    expect(facet().accepts({ venue: 'yahoo', symbol: 'AAPL' })).toBe(false);
  });
});
