// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
import { describe, expect, it } from 'vitest';
import { createKalshiCatalog, fetchCatalogRows, symbolRowOf } from '../src/host/catalog.ts';
import { KalshiError } from '../src/host/errors.ts';
import { parseMarketRecord } from '../src/host/parse.ts';
import { CATALOG_MARKETS, catalogPage, fakePort, MVE_MARKET, NOT_FOUND_BODY } from './helpers.ts';

const MARKET_KEY = 'prediction' as const;

/** 造一份只有本页的 `/markets` 响应。 */
function pageOf(markets: readonly unknown[], cursor?: string) {
  return { markets, ...(cursor === undefined ? {} : { cursor }) };
}

describe('kalshi catalog 映射', () => {
  it('ticker 原样、description 是「问题 · 合约」、type 是 prediction、mintick 取上游档位', async () => {
    const port = fakePort(() => ({ status: 200, body: pageOf(CATALOG_MARKETS) }));
    const rows = await createKalshiCatalog().list(MARKET_KEY, port);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toEqual({
      ticker: 'KXNBATOTAL-26NOV27NOPLAC-198',
      description: 'Full Game: Over 197.5 points scored · Over 197.5 points',
      type: 'prediction',
      mintick: 0.01,
    });
    // 带小数点的 ticker 逐字保留：它是图表的身份。
    expect(rows[2]!.ticker).toBe('KXBTCD-26NOV2817-T58999.99');
    expect(rows[2]!.description).toBe('Bitcoin price on Nov 28, 2026? · $59,000 or above');
  });

  it('title 与 yes_sub_title 相同时不重复拼接', () => {
    const record = parseMarketRecord({ ...CATALOG_MARKETS[1], title: 'Tie', yes_sub_title: 'Tie' })!;
    expect(symbolRowOf(record)).toEqual({
      ticker: CATALOG_MARKETS[1].ticker,
      description: 'Tie',
      type: 'prediction',
      mintick: 0.01,
    });
  });

  it('没有 title 时退回 yes_sub_title；两者都没有时只有 ticker', () => {
    expect(symbolRowOf(parseMarketRecord({ ticker: 'KXTIE-26NOV28-A', yes_sub_title: 'Tie' })!).description).toBe('Tie');
    expect(symbolRowOf(parseMarketRecord({ ticker: 'KXTIE-26NOV28-A' })!))
      .toEqual({ ticker: 'KXTIE-26NOV28-A', type: 'prediction' });
  });
});

describe('kalshi catalog 过滤', () => {
  it('剔掉 KXMVE 组合市场与非 active 市场', async () => {
    const closed = { ...CATALOG_MARKETS[1], ticker: 'KXESOCCERGAME-26NOV280219TRINGIGI-CLOSED', status: 'closed' };
    const port = fakePort(() => ({ status: 200, body: pageOf([MVE_MARKET, closed, ...CATALOG_MARKETS]) }));
    const rows = await createKalshiCatalog().list(MARKET_KEY, port);
    expect(rows.map((row) => row.ticker)).toEqual([
      'KXNBATOTAL-26NOV27NOPLAC-198',
      'KXESOCCERGAME-26NOV280219TRINGIGI-TRIN',
      'KXBTCD-26NOV2817-T58999.99',
    ]);
  });

  it('跨页同 ticker 只留第一次出现的那行', async () => {
    const port = fakePort(() => ({
      status: 200,
      body: pageOf([CATALOG_MARKETS[0], CATALOG_MARKETS[0]], undefined),
    }));
    const rows = await createKalshiCatalog().list(MARKET_KEY, port);
    expect(rows).toHaveLength(1);
  });
});

describe('kalshi catalog 分页', () => {
  it('短页就停：只读一页，且请求带 status=open / mve_filter=exclude / limit=100', async () => {
    const port = fakePort(() => ({ status: 200, body: pageOf(CATALOG_MARKETS, 'CURSOR-1') }));
    await createKalshiCatalog().list(MARKET_KEY, port);
    expect(port.calls).toHaveLength(1);
    const url = new URL(port.calls[0]!.url);
    expect(url.origin + url.pathname).toBe('https://api.elections.kalshi.com/trade-api/v2/markets');
    expect(url.searchParams.get('status')).toBe('open');
    expect(url.searchParams.get('mve_filter')).toBe('exclude');
    expect(url.searchParams.get('limit')).toBe('100');
    expect(url.searchParams.get('cursor')).toBeNull();
    expect(port.calls[0]!.headers?.['user-agent']).toBe('dsh-invest-provider-kalshi/0.1 (support@dsh-invest.com)');
  });

  it('满页且带 cursor 才翻页，第二页用上一页的 cursor', async () => {
    const full = catalogPage(100);
    const port = fakePort((url) => {
      if (url.includes('cursor=CURSOR-1')) {
        return { status: 200, body: pageOf([CATALOG_MARKETS[2]]) };
      }
      return { status: 200, body: pageOf(full, 'CURSOR-1') };
    });
    const rows = await fetchCatalogRows(port);
    expect(port.calls).toHaveLength(2);
    expect(port.calls[1]!.url).toContain('cursor=CURSOR-1');
    expect(rows).toHaveLength(101);
  });

  it('满页但没有 cursor 也停（不会永远翻下去）', async () => {
    const port = fakePort(() => ({ status: 200, body: pageOf(catalogPage(100)) }));
    const rows = await fetchCatalogRows(port);
    expect(port.calls).toHaveLength(1);
    expect(rows).toHaveLength(100);
  });

  it('最多读 3 页', async () => {
    let index = 0;
    const port = fakePort(() => {
      index += 1;
      return { status: 200, body: pageOf(catalogPage(100), `CURSOR-${String(index)}`) };
    });
    await fetchCatalogRows(port);
    expect(port.calls).toHaveLength(3);
  });

  it('pages 可注入（测试/镜像）', async () => {
    const port = fakePort(() => ({ status: 200, body: pageOf(catalogPage(100), 'CURSOR-X') }));
    await fetchCatalogRows(port, { pages: 1 });
    expect(port.calls).toHaveLength(1);
  });
});

describe('kalshi catalog 错误', () => {
  it('429 → rate-limited，其它非 2xx → upstream-error', async () => {
    for (const [status, code] of [[429, 'rate-limited'], [500, 'upstream-error'], [403, 'upstream-error']] as const) {
      const catalog = createKalshiCatalog();
      const error = await catalog.list(MARKET_KEY, fakePort(() => ({ status, body: NOT_FOUND_BODY })))
        .catch((one: unknown) => one);
      expect(error).toBeInstanceOf(KalshiError);
      expect((error as KalshiError).code).toBe(code);
    }
  });

  it('形状不认识（缺 markets 数组）→ upstream-error', async () => {
    for (const body of [null, 'oops', { data: [] }]) {
      const error = await createKalshiCatalog().list(MARKET_KEY, fakePort(() => ({ status: 200, body })))
        .catch((one: unknown) => one);
      expect((error as KalshiError).code).toBe('upstream-error');
    }
  });

  it('单行缺 ticker 只跳过那一行，整页照读', async () => {
    const port = fakePort(() => ({
      status: 200,
      body: pageOf([{ title: 'no ticker' }, CATALOG_MARKETS[0]]),
    }));
    const rows = await createKalshiCatalog().list(MARKET_KEY, port);
    expect(rows.map((row) => row.ticker)).toEqual(['KXNBATOTAL-26NOV27NOPLAC-198']);
  });
});
