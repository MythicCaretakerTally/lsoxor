// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
/**
 * 详情面：A 股公告映射成 NewsFeed。
 *
 * @module tests/detail
 */

import { describe, expect, it } from 'vitest';
import type { DetailPorts } from 'dsh-invest';
import { lixingerDetailFacet, stockCodeOf } from '../src/host/detail.ts';
import { lixingerManifest } from '../src/shared/manifest.ts';
import { FIXED_NOW, fakePort } from './helpers.ts';

const TOKEN = { credentials: () => ({ resolve: async () => ({ value: 'token' }) }) };

const body = {
  code: 1,
  data: [
    { date: '2026-11-18', linkText: '关于回购的公告', linkUrl: 'https://example.test/a.pdf', linkType: 'PDF' },
    { date: '2026-11-20', linkText: '股东大会决议', linkUrl: 'https://example.test/b.pdf' },
    { linkText: '缺日期' },
  ],
};

function portsOf(reply: (url: string) => { status: number; body: unknown }): DetailPorts {
  const { port } = fakePort(reply);
  return {
    fetchJson: port.fetchJson,
    now: () => FIXED_NOW,
    warn: () => {},
  } as unknown as DetailPorts;
}

describe('lixingerDetailFacet', () => {
  it('manifest 只声明 announcements / stock:cn', () => {
    const facet = lixingerManifest({ ...TOKEN, now: () => FIXED_NOW }).facets.detail!;
    expect(facet.caps.sections).toEqual(['announcements']);
    expect(facet.caps.planes).toEqual(['stock:cn']);
    expect(facet.priority).toBe(110);
    expect(facet.accepts!({ venue: 'tencent', symbol: '600519' })).toBe(true);
    expect(facet.accepts!({ venue: 'tencent', symbol: 'AAPL' })).toBe(false);
  });

  it('公告按日期倒序，带原文链接', async () => {
    const facet = lixingerDetailFacet({ ...TOKEN, now: () => FIXED_NOW });
    const result = await facet.announcements!({
      venue: 'tencent', ticker: '600519', locale: 'zh', limit: 10,
    }, portsOf(() => ({ status: 200, body })));
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('应为成功');
    expect(result.data.items.map((one) => one.title)).toEqual(['股东大会决议', '关于回购的公告']);
    expect(result.data.items[1]).toMatchObject({
      source: '理杏仁', kind: 'announcement', url: 'https://example.test/a.pdf',
    });
  });

  it('没配 Token 时回 unavailable，不把没配算成源坏', async () => {
    const facet = lixingerDetailFacet({
      environment: () => ({}),
      now: () => FIXED_NOW,
    });
    const result = await facet.announcements!({
      venue: 'tencent', ticker: '600519', locale: 'zh',
    }, portsOf(() => ({ status: 200, body })));
    expect(result).toMatchObject({ ok: false, code: 'unavailable' });
  });

  it('非 A 股代码是 not-covered', async () => {
    const facet = lixingerDetailFacet({ ...TOKEN, now: () => FIXED_NOW });
    const result = await facet.announcements!({
      venue: 'finnhub', ticker: 'AAPL', locale: 'en',
    }, portsOf(() => ({ status: 200, body })));
    expect(result).toMatchObject({ ok: false, code: 'not-covered' });
  });

  it('代码归一', () => {
    expect(stockCodeOf('sh600519')).toBe('600519');
    expect(stockCodeOf('600519.SH')).toBe('600519');
    expect(stockCodeOf('AAPL')).toBeUndefined();
  });
});
