// 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import { describe, expect, test } from 'vitest';
import type { DetailLivePorts, DetailPorts, DetailProvider, DetailQuery } from 'dsh-invest';
import {
  BINANCE_DETAIL_ID,
  binanceDetailProvider,
  parseBinanceTicker,
} from '../src/host/detail.ts';

const CLOSE_TIME = Date.UTC(2026, 10, 6, 0, 0, 0);

function tickerBody(overrides: Record<string, unknown> = {}) {
  return {
    symbol: 'BTCUSDT',
    priceChange: '500.00000000',
    priceChangePercent: '0.483',
    prevClosePrice: '103500.00000000',
    lastPrice: '104000.00000000',
    openPrice: '103500.00000000',
    highPrice: '104500.00000000',
    lowPrice: '103000.00000000',
    volume: '1234.56000000',
    quoteVolume: '128000000.00000000',
    closeTime: CLOSE_TIME,
    ...overrides,
  };
}

interface Reply {
  readonly status: number;
  readonly body: unknown;
}

function query(overrides: Partial<DetailQuery> = {}): DetailQuery {
  return { venue: 'binance', ticker: 'BTCUSDT', locale: 'zh', ...overrides };
}


function fakePorts(
  reply: (url: string) => Reply,
  now: () => number = () => CLOSE_TIME,
): { ports: DetailPorts; calls: string[]; times: number[] } {
  const calls: string[] = [];
  const times: number[] = [];
  return {
    calls,
    times,
    ports: {
      fetchJson: async (url: string) => {
        calls.push(url);
        times.push(now());
        return reply(url);
      },
      now,
      warn: () => {},
    },
  };
}

describe('parseBinanceTicker', () => {
  test('字段缺失时只返回能读到的部分', () => {
    const parsed = parseBinanceTicker({ lastPrice: '1.5' });
    expect(parsed).toMatchObject({ last: 1.5 });
    expect(parsed?.prevClose).toBeUndefined();
    expect(parsed?.asOf).toBeUndefined();
  });

  test('没有最新价与昨收时返回 undefined', () => {
    expect(parseBinanceTicker({ symbol: 'BTCUSDT' })).toBeUndefined();
    expect(parseBinanceTicker([])).toBeUndefined();
  });
});


/** Binance 资产目录 fixture：只留本面板需要的字段。 */
const ASSET_ROWS = [{
  assetCode: 'BTC',
  assetName: 'Bitcoin',
  chineseName: '比特币',
  tags: ['Payments', 'mining-zone'],
  enLink: 'https://www.binance.com/en/support/announcement/detail/bitcoin',
  cnLink: 'https://www.binance.com/zh-CN/support/announcement/detail/bitcoin',
  createTime: Date.UTC(2017, 7, 17),
  trading: true,
  delisted: false,
  assetDigit: 8,
}];

const NEWS_BODY = {
  code: '000000',
  success: true,
  data: {
    catalogs: [
      {
        catalogName: 'Latest Binance News',
        articles: [
          { id: 101, code: 'btc-news', title: 'Binance Lists New Bitcoin Pair', releaseDate: Date.UTC(2026, 10, 5) },
          { id: 102, code: 'eth-news', title: 'Ethereum Upgrade Update', releaseDate: Date.UTC(2026, 10, 4) },
        ],
      },
      {
        catalogName: 'New Cryptocurrency Listing',
        articles: [
          { id: 103, code: 'btc-listing', title: 'Binance Will List Bitcoin (BTC)', releaseDate: Date.UTC(2026, 10, 3) },
        ],
      },
    ],
  },
};

function infoReply(url: string): Reply {
  if (url.includes('get-all-asset')) return { status: 200, body: { code: '000000', success: true, data: ASSET_ROWS } };
  if (url.includes('cms/article/list/query')) return { status: 200, body: NEWS_BODY };
  if (url.includes('/ticker/24hr')) return { status: 200, body: tickerBody() };
  return { status: 404, body: {} };
}

describe('binance info provider', () => {
  test('profile：币种资料 + 标签 + 24h 行情 + 币安文章链接', async () => {
    const { ports } = fakePorts(infoReply);
    const result = await binanceDetailProvider().profile!(query(), ports);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.title).toBe('Bitcoin');
    expect(result.data.subtitle).toContain('BTCUSDT');
    const overview = result.data.sections.find((one) => one.id === 'asset-overview');
    expect(overview?.kind).toBe('facts');
    if (overview?.kind === 'facts') {
      expect(overview.facts.find((one) => one.label === '资产代码')?.value).toBe('BTC');
      expect(overview.facts.find((one) => one.label === '中文名')?.value).toBe('比特币');
      expect(overview.facts.find((one) => one.label === '交易状态')?.value).toBe('交易中');
    }
    const tags = result.data.sections.find((one) => one.id === 'asset-tags');
    expect(tags?.kind === 'facts' ? tags.facts[0]?.value : undefined).toBe('Payments、mining-zone');
    const market = result.data.sections.find((one) => one.id === 'asset-market');
    if (market?.kind === 'facts') {
      expect(market.facts.find((one) => one.label === '最新价')?.value).toBe('104000.00');
      expect(market.facts.find((one) => one.label === '24h涨跌')?.value).toBe('0.48%');
    }
    const links = result.data.sections.find((one) => one.id === 'asset-links');
    expect(links?.kind === 'facts' ? links.facts[0]?.value : undefined).toContain('binance.com');
    expect(result.asOf).toBe(CLOSE_TIME);
  });

  test('profile：资产目录 200 但没有数据 → upstream-error，不画假简况', async () => {
    const { ports } = fakePorts((url) => url.includes('get-all-asset')
      ? { status: 200, body: { code: '000000', success: true, data: [] } }
      : infoReply(url));
    const result = await binanceDetailProvider().profile!(query(), ports);
    expect(result).toMatchObject({ ok: false, code: 'upstream-error', retryable: true });
  });

  test('news：只留标题含 BTC 的 Binance 公告，按时间倒序', async () => {
    const { ports, calls } = fakePorts(infoReply);
    const result = await binanceDetailProvider().news!(query(), ports);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.items.map((one) => one.id)).toEqual(['101', '103']);
    expect(result.data.items[0]?.source).toBe('Binance 公告');
    expect(result.data.items[0]?.url).toContain('btc-news');
    expect(result.data.items[0]?.summary).toBe('Latest Binance News');
    expect(calls.some((url) => url.includes('cms/article/list/query'))).toBe(true);
  });

  test('news：cursor 是 Binance 页码；没有匹配时 ok + 空 items', async () => {
    const { ports, calls } = fakePorts((url) => url.includes('cms/article/list/query')
      ? { status: 200, body: { code: '000000', success: true, data: { catalogs: [{ catalogName: 'x', articles: [
        { id: 1, code: 'a', title: 'Something Else', releaseDate: Date.UTC(2026, 10, 1) },
      ] }] } } }
      : infoReply(url));
    const result = await binanceDetailProvider().news!(query({ ticker: 'BTCUSDT', limit: 2, cursor: '3' }), ports);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.items).toEqual([]);
    expect(calls.some((url) => url.includes('pageNo=3') && url.includes('pageSize=2'))).toBe(true);
  });
});
