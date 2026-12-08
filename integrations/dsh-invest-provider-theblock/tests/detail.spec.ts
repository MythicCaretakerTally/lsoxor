// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/**
 * The Block 资讯 provider:归一化、标题过滤、limit、失败分类与 asOf。
 *
 * 全部用固定 XML 夹具,不碰网络。两条判据:
 *
 *  · **没有匹配项是 not-covered**,不是空数组 —— 否则核心不会再问下一个
 *    provider,Binance 公告这类回退源就永远轮不到;
 *  · **失败是结果对象**:429/5xx/网络异常都折成可重试结果,一个都不能抛到面板。
 *
 * @module tests/detail
 */

import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import type { DetailFetchJson, DetailPorts, DetailQuery } from 'dsh-invest';
import {
  parseTheBlockNews,
  theBlockNewsProvider,
} from '../src/host/detail.ts';
import { baseAssetOf, cryptoPairOf, titleMatches } from '../src/host/symbol.ts';
import { PRIORITY, RSS_URL, VENUE_ID } from '../src/shared/descriptor.ts';

const FIXTURE = readFileSync(new URL('./fixtures/theblock-rss.xml', import.meta.url), 'utf8');
const NOW = Date.parse('2026-11-05T12:00:00Z');

/** 只给这一份夹具的端口。 */
function ports(fetchJson: DetailFetchJson): DetailPorts {
  return { fetchJson, now: () => NOW, warn: () => {} };
}

/** 一个只回固定状态/体的出站面。 */
function httpOf(status: number, body: unknown) {
  const calls: string[] = [];
  const fetchJson = (async (url: string) => {
    calls.push(url);
    return { status, body };
  }) as DetailFetchJson;
  return { fetchJson, calls };
}

/** 查询。 */
function query(
  ticker: string,
  venue = 'binance',
  extra: Partial<Pick<DetailQuery, 'limit' | 'cursor'>> = {},
): DetailQuery {
  return { venue, ticker, locale: 'zh', ...extra };
}

describe('symbol', () => {
  test('归一化三种写法到 BASEQUOTE', () => {
    expect(cryptoPairOf('BTCUSDT')).toBe('BTCUSDT');
    expect(cryptoPairOf('btc/usdt')).toBe('BTCUSDT');
    expect(cryptoPairOf('BTC-USDT')).toBe('BTCUSDT');
    expect(cryptoPairOf('BINANCE:BTCUSDT')).toBe('BTCUSDT');
    expect(cryptoPairOf('BINANCE:BTCUSDT')).toBe('BTCUSDT');
    expect(cryptoPairOf('BINANCE:BTC/USDT')).toBe('BTCUSDT');
    // ccxt 的永续写法带结算段;结算段不改变「这是哪只币」。
    expect(cryptoPairOf('BTC/USDT:USDT')).toBe('BTCUSDT');
    expect(cryptoPairOf('1000SHIBUSDT')).toBe('1000SHIBUSDT');
  });

  test('拒绝 A 股、带点代码与没有报价后缀的写法', () => {
    expect(cryptoPairOf('600519')).toBeUndefined();
    expect(cryptoPairOf('000001.SZ')).toBeUndefined();
    expect(cryptoPairOf('700.HK')).toBeUndefined();
    expect(cryptoPairOf('AAPL')).toBeUndefined();
    expect(cryptoPairOf('USDT')).toBeUndefined();
    expect(cryptoPairOf('')).toBeUndefined();
  });

  test('base 资产与标题匹配(代码或全名,大小写不敏感,按词边界)', () => {
    expect(baseAssetOf('BTCUSDT')).toBe('BTC');
    expect(baseAssetOf('ETHBTC')).toBe('ETH');

    expect(titleMatches('Bitcoin tops $100,000', 'BTC')).toBe(true);
    expect(titleMatches('bitcoin tops $100,000', 'BTC')).toBe(true);
    expect(titleMatches('BTC breaks out', 'BTC')).toBe(true);
    expect(titleMatches('Ethereum upgrade ships', 'ETH')).toBe(true);
    expect(titleMatches('Ether ETF flows', 'ETH')).toBe(true);
    expect(titleMatches('Solana DeFi', 'SOL')).toBe(true);
    // 合约乘数前缀要能剥回真实币种,才能命中全名。
    expect(titleMatches('Shiba Inu burns tokens', '1000SHIB')).toBe(true);

    // 词边界:不能把 BTCUSDT 或 abtc 当成 BTC。
    expect(titleMatches('BTCUSDT pair delisted', 'BTC')).toBe(false);
    expect(titleMatches('abtc wallet', 'BTC')).toBe(false);
    expect(titleMatches('Apple services', 'BTC')).toBe(false);
  });
});

describe('accepts', () => {
  test('只认 crypto venue 上的加密交易对', () => {
    const detail = theBlockNewsProvider();
    for (const [venue, ticker] of [
      ['binance', 'BTCUSDT'],
      ['binance', 'BTC/USDT'],
      ['binance', 'BINANCE:BTCUSDT'],
      ['binance', 'ETHUSDT'],
      ['coinbase', 'BTC/USD'],
      ['okx', 'SOL-USDT'],
      ['gate', 'BTC/USDT'],
    ] as const) {
      expect(detail.accepts({ venue, ticker })).toBe(true);
    }
  });

  test('A 股 / 美股 / 港股与已知传统 venue 都不认', () => {
    const detail = theBlockNewsProvider();
    expect(detail.accepts({ venue: 'tencent', ticker: '600519' })).toBe(false);
    expect(detail.accepts({ venue: 'tencent', ticker: '000001' })).toBe(false);
    expect(detail.accepts({ venue: 'fmp', ticker: 'AAPL' })).toBe(false);
    expect(detail.accepts({ venue: 'longbridge', ticker: '700.HK' })).toBe(false);
    expect(detail.accepts({ venue: 'binance', ticker: 'AAPL' })).toBe(false);
    expect(detail.accepts({ venue: 'binance', ticker: '' })).toBe(false);
  });

  test('长尾 ccxt venue 是开放集合:未知 id 按候选处理,但 ticker 仍要像交易对', () => {
    const detail = theBlockNewsProvider();
    expect(detail.accepts({ venue: 'some-new-exchange', ticker: 'BTCUSDT' })).toBe(true);
    expect(detail.accepts({ venue: 'some-new-exchange', ticker: 'AAPL' })).toBe(false);
    expect(detail.accepts({ venue: 'nasdaq', ticker: 'BTCUSD' })).toBe(false);
  });

  test('元数据:id / label / priority / 只提供 news', () => {
    const detail = theBlockNewsProvider();
    // 核心把 manifest 的 detail 切面按 section 投影成 `<venue>:<section>`；这里是直连 provider 的 id。
    expect(detail.id).toBe(`${VENUE_ID}:detail`);
    expect(detail.id).toBe('theblock:detail');
    expect(detail.label).toEqual({ zh: 'The Block', en: 'The Block' });
    expect(detail.priority).toBe(PRIORITY);
    expect(detail.priority).toBe(45);
    expect(typeof detail.news).toBe('function');
    expect(detail.profile).toBeUndefined();
  });
});

describe('news', () => {
  test('BTC:过滤标题、按时间倒序、摘要去 HTML 且不超过 200 字', async () => {
    const { fetchJson, calls } = httpOf(200, FIXTURE);
    const result = await theBlockNewsProvider().news!(query('BTCUSDT'), ports(fetchJson));
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(calls).toEqual([RSS_URL]);
    expect(result.asOf).toBe(Date.parse('Thu, 05 Nov 2026 10:00:00 +0000'));
    expect(result.data.items).toHaveLength(2);
    expect(result.data.nextCursor).toBeUndefined();

    const [first, second] = result.data.items;
    expect(first?.title).toContain('Bitcoin ETF inflows');
    expect(first?.source).toBe('The Block');
    expect(first?.kind).toBe('news');
    expect(first?.url).toBe('https://www.theblock.co/news/markets/2026-11-05-bitcoin-etf-inflows-record');
    expect(first?.id).toBe('btc-etf-inflows-record');
    expect(first?.summary).toBeDefined();
    expect(first?.summary).not.toContain('<p>');
    expect(first?.summary?.length).toBeLessThanOrEqual(200);
    expect(first?.summary?.length).toBe(200);

    expect(second?.title).toContain('Bitcoin miners');
    expect(second?.publishedAt).toBeLessThan(first?.publishedAt ?? 0);
  });

  test('标题里的代码与全名都能命中(Ether / Ethereum / Solana)', async () => {
    const detail = theBlockNewsProvider();
    const eth = await detail.news!(query('ETHUSDT'), ports(httpOf(200, FIXTURE).fetchJson));
    expect(eth.ok).toBe(true);
    if (!eth.ok) return;
    expect(eth.data.items).toHaveLength(2);
    expect(eth.data.items.map((one) => one.title).join(' ')).toContain('Ethereum');
    expect(eth.data.items.map((one) => one.title).join(' ')).toContain('Ether');

    const sol = await detail.news!(query('SOLUSDT'), ports(httpOf(200, FIXTURE).fetchJson));
    expect(sol.ok).toBe(true);
    if (!sol.ok) return;
    expect(sol.data.items).toHaveLength(1);
    expect(sol.data.items[0]?.title).toContain('Solana');
  });

  test('外链只留 http(s):javascript: 的那条没有 url', async () => {
    const result = await theBlockNewsProvider().news!(
      query('ETHUSDT'),
      ports(httpOf(200, FIXTURE).fetchJson),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const ether = result.data.items.find((one) => one.title.includes('Ether ETF'));
    expect(ether).toBeDefined();
    expect(ether?.url).toBeUndefined();
  });

  test('没有匹配项 → not-covered(让核心继续问下一个 provider)', async () => {
    const { fetchJson } = httpOf(200, FIXTURE);
    const result = await theBlockNewsProvider().news!(query('DOGEUSDT'), ports(fetchJson));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('not-covered');
    expect(result.message).toContain('DOGE');
    expect(result.message).toContain('全站新闻流');
  });

  test('limit 收进 1–50;cursor 被忽略,不产生 nextCursor', async () => {
    const detail = theBlockNewsProvider();
    const one = await detail.news!(query('BTCUSDT', 'binance', { limit: 1 }), ports(httpOf(200, FIXTURE).fetchJson));
    expect(one.ok).toBe(true);
    if (one.ok) expect(one.data.items).toHaveLength(1);

    const zero = await detail.news!(query('BTCUSDT', 'binance', { limit: 0 }), ports(httpOf(200, FIXTURE).fetchJson));
    expect(zero.ok).toBe(true);
    if (zero.ok) expect(zero.data.items).toHaveLength(1);

    const huge = await detail.news!(query('BTCUSDT', 'binance', { limit: 999 }), ports(httpOf(200, FIXTURE).fetchJson));
    expect(huge.ok).toBe(true);
    if (huge.ok) expect(huge.data.items).toHaveLength(2);

    const { fetchJson, calls } = httpOf(200, FIXTURE);
    const paged = await detail.news!(
      query('BTCUSDT', 'binance', { cursor: 'https://www.theblock.co/rss.xml?paged=2' }),
      ports(fetchJson),
    );
    expect(paged.ok).toBe(true);
    if (paged.ok) expect(paged.data.nextCursor).toBeUndefined();
    expect(calls).toEqual([RSS_URL]);
  });

  test('选中的不是 crypto venue 或 ticker 时不打上游', async () => {
    const { fetchJson, calls } = httpOf(200, FIXTURE);
    const result = await theBlockNewsProvider().news!(
      { venue: 'fmp', ticker: 'AAPL', locale: 'zh' },
      ports(fetchJson),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe('not-covered');
    expect(calls).toHaveLength(0);
  });

  test('404 → not-covered;429 → rate-limited;5xx → upstream-error', async () => {
    const detail = theBlockNewsProvider();
    const notFound = await detail.news!(query('BTCUSDT'), ports(httpOf(404, 'nope').fetchJson));
    expect(notFound.ok).toBe(false);
    if (!notFound.ok) expect(notFound.code).toBe('not-covered');

    const limited = await detail.news!(query('BTCUSDT'), ports(httpOf(429, 'slow down').fetchJson));
    expect(limited.ok).toBe(false);
    if (!limited.ok) {
      expect(limited.code).toBe('rate-limited');
      expect(limited.retryable).toBe(true);
    }

    for (const status of [500, 503]) {
      const failed = await detail.news!(query('BTCUSDT'), ports(httpOf(status, 'oops').fetchJson));
      expect(failed.ok).toBe(false);
      if (!failed.ok) {
        expect(failed.code).toBe('upstream-error');
        expect(failed.retryable).toBe(true);
      }
    }
  });

  test('200 但不是文本 / 不是 RSS / 网络异常都不抛', async () => {
    const detail = theBlockNewsProvider();

    const notText = await detail.news!(query('BTCUSDT'), ports(httpOf(200, { hello: 'world' }).fetchJson));
    expect(notText.ok).toBe(false);
    if (!notText.ok) expect(notText.code).toBe('upstream-error');

    const notRss = await detail.news!(query('BTCUSDT'), ports(httpOf(200, '<html>not a feed</html>').fetchJson));
    expect(notRss.ok).toBe(false);
    if (!notRss.ok) expect(notRss.code).toBe('upstream-error');

    const throwing = (async () => { throw new Error('socket hang up'); }) as DetailFetchJson;
    const failed = await detail.news!(query('BTCUSDT'), ports(throwing));
    expect(failed.ok).toBe(false);
    if (!failed.ok) {
      expect(failed.code).toBe('upstream-error');
      expect(failed.retryable).toBe(true);
      expect(failed.message).toContain('socket hang up');
    }
  });

  test('没有 pubDate 的条目用 now 兜底,asOf 随之落到 now', async () => {
    const xml = `<rss><channel><item>
      <title>Bitcoin at a crossroads</title>
      <link>https://www.theblock.co/news/markets/no-date</link>
      <guid>no-date</guid>
      <description><![CDATA[<p>Bitcoin is testing a key level.</p>]]></description>
    </item></channel></rss>`;
    const result = await theBlockNewsProvider().news!(
      query('BTCUSDT'),
      ports(httpOf(200, xml).fetchJson),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.items[0]?.publishedAt).toBe(NOW);
    expect(result.asOf).toBe(NOW);
  });
});

describe('parseTheBlockNews', () => {
  test('空频道与没有匹配项都给空 items(由 provider 折成 not-covered)', () => {
    const empty = parseTheBlockNews('<rss><channel></channel></rss>', {
      base: 'BTC',
      limit: 20,
      now: NOW,
    });
    expect(empty).toEqual({ feed: { items: [] } });
  });

  test('坏文档返回 undefined', () => {
    expect(parseTheBlockNews('<html></html>', { base: 'BTC', limit: 20, now: NOW })).toBeUndefined();
  });
});
