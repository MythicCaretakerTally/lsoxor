// free signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { createFortytwoDetail, profileOf } from '../src/host/detail.ts';
import { parseMarket } from '../src/host/parse.ts';
import { ADDRESS, MARKET, TICKER, fakePort } from './helpers.ts';

const BASE = 'https://example.test/';
const NOW = 1_780_963_200_000;

describe('fortytwo detail', () => {
  it('简况给出选中 outcome、全部结果表与结算事实', () => {
    const market = parseMarket(MARKET)!;
    const selected = market.outcomes.find((one) => one.tokenId === '2')!;
    const profile = profileOf(market, selected, 'en', NOW);
    expect(profile.title).toBe('2026 World Cup Winner ?');
    expect(profile.subtitle).toContain('Argentina');
    expect(profile.prediction).toEqual({
      endDate: Date.parse('2026-07-19T19:00:00Z'),
      closed: false,
    });
    expect(profile.sections.some((section) => section.id === 'outcomes' && section.kind === 'table')).toBe(true);
  });

  it('读市场详情时带 locale；token 不存在返回 not-covered', async () => {
    const port = fakePort(() => ({ status: 200, body: MARKET }));
    const facet = createFortytwoDetail({ base: BASE, now: () => NOW });
    const profile = facet.profile;
    if (profile === undefined) throw new Error('detail profile 未实现');
    const result = await profile(
      { venue: 'fortytwo', ticker: TICKER, locale: 'zh' },
      { fetchJson: port.fetchJson, now: () => NOW, warn: () => {} },
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.title).toBe('2026 World Cup Winner ?');
      expect(result.data.prediction?.closed).toBe(false);
    }
    expect(port.calls[0]?.url).toContain(encodeURIComponent(ADDRESS));
    expect(port.calls[0]?.url).toContain('locale=zh');

    const unknown = await profile(
      { venue: 'fortytwo', ticker: `${ADDRESS}.999`, locale: 'en' },
      { fetchJson: fakePort(() => ({ status: 200, body: MARKET })).fetchJson, now: () => NOW, warn: () => {} },
    );
    expect(unknown).toMatchObject({ ok: false, code: 'not-covered' });
  });

  it('404 是 not-covered', async () => {
    const facet = createFortytwoDetail({ base: BASE });
    const profile = facet.profile;
    if (profile === undefined) throw new Error('detail profile 未实现');
    const result = await profile(
      { venue: 'fortytwo', ticker: TICKER, locale: 'en' },
      { fetchJson: fakePort(() => ({ status: 404, body: {} })).fetchJson, now: () => NOW, warn: () => {} },
    );
    expect(result).toMatchObject({ ok: false, code: 'not-covered' });
  });
});
